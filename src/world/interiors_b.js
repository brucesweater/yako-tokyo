// interiors_b.js (v2) — furnishes the rooms of kind apartment, dealer, bar, lobby and skydeck.
// Uses the shell kit in rooms.js (room-local frame u/v, lit materials, groups that are culled with the room).
// Per room: a handful of merged meshes (solid, atlas, glow-atlas, lamps, + extras), colliders, spots, static people.
// One canvas atlas for every label / poster / screen in this file (drawn once in init()).
//
// Exports: init(), update(dt), stats() → per room {calls, tris, spots}, checkPaths() → reachability test (debug),
//          refreshPlush() (re-reads venues.collection('plush') and fills the apartment shelf).
import * as THREE from 'three';
import { G } from '../core/g.js';
import * as LAY from './layout.js';
import * as rooms from './rooms.js';
import * as peds from '../entities/peds.js';
import * as vehicles from '../entities/vehicles.js';
import * as venues from '../game/venues.js';
import { clamp, JP_FONT, JP_SERIF } from '../core/util.js';

// ───────────────────────── geometry buffer (object space: x = -u, y = height above floor, z = v) ─────────────────────────
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color(), _v = new THREE.Vector3(), _n3 = new THREE.Matrix3();
class Buf {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.i = []; this.vc = 0; }
  add(geo, m, col, rect, ao) {
    const P = geo.attributes.position, N = geo.attributes.normal, U = geo.attributes.uv;
    _n3.getNormalMatrix(m); _c.set(col);
    const base = this.vc;
    for (let k = 0; k < P.count; k++) {
      _v.fromBufferAttribute(P, k).applyMatrix4(m); this.p.push(_v.x, _v.y, _v.z);
      const a = ao ? 0.66 + 0.34 * clamp(_v.y / 0.45, 0, 1) : 1;
      _v.fromBufferAttribute(N, k).applyMatrix3(_n3).normalize(); this.n.push(_v.x, _v.y, _v.z);
      let uu = U ? U.getX(k) : 0, vv = U ? U.getY(k) : 0;
      if (rect) { uu = rect.u0 + uu * (rect.u1 - rect.u0); vv = rect.v0 + vv * (rect.v1 - rect.v0); }
      this.uv.push(uu, vv); this.c.push(_c.r * a, _c.g * a, _c.b * a);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) this.i.push(base + geo.index.getX(k));
    else for (let k = 0; k < P.count; k++) this.i.push(base + k);
    this.vc += P.count;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const BOX = new THREE.BoxGeometry(1, 1, 1), PLANE = new THREE.PlaneGeometry(1, 1);
const CYL = new Map(), SPH = new Map();
function cylGeo(k, seg) { const key = k.toFixed(2) + '|' + seg; let g = CYL.get(key); if (!g) { g = new THREE.CylinderGeometry(k, 1, 1, seg, 1); CYL.set(key, g); } return g; }
function sphGeo(seg) { let g = SPH.get(seg); if (!g) { g = new THREE.SphereGeometry(1, seg, Math.max(4, (seg * 0.6) | 0)); SPH.set(seg, g); } return g; }
function put(buf, geo, ox, oy, oz, sx, sy, sz, rx, ry, rz, col, rect = null, ao = true) {
  _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  _m4.compose(_p.set(ox, oy, oz), _q, _s.set(sx, sy, sz));
  buf.add(geo, _m4, col, rect, ao);
}
// local helpers (u, v room-local; y above the floor)
const bx = (buf, u0, u1, y0, y1, v0, v1, col, ao = true) => put(buf, BOX, -(u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2, Math.abs(u1 - u0), y1 - y0, Math.abs(v1 - v0), 0, 0, 0, col, null, ao);
const bxr = (buf, cu, cy, cv, w, h, d, ly, col, rx = 0, rz = 0) => put(buf, BOX, -cu, cy, cv, w, h, d, rx, ly, rz, col);
const cyl = (buf, cu, y0, cv, rb, rt, h, seg, col, ao = true) => put(buf, cylGeo(rt / rb, seg), -cu, y0 + h / 2, cv, rb, h, rb, 0, 0, 0, col, null, ao);
const cylR = (buf, cu, cy, cv, r, len, seg, rx, ly, rz, col) => put(buf, cylGeo(1, seg), -cu, cy, cv, r, len, r, rx, ly, rz, col);
const sph = (buf, cu, cy, cv, rx, ry, rz, col, seg = 10, ao = true) => put(buf, sphGeo(seg), -cu, cy, cv, rx, ry, rz, 0, 0, 0, col, null, ao);
const quad = (buf, rect, cu, cy, cv, w, h, face, col = 0xffffff) => put(buf, PLANE, -cu, cy, cv, w, h, 1, 0, face, 0, col, rect, false);
const fquad = (buf, rect, cu, cv, w, d, ry, y, col = 0xffffff) => put(buf, PLANE, -cu, y, cv, w, d, 1, -Math.PI / 2, ry, 0, col, rect, false);
// model placer: model faces +Z (local yaw ly), model +x = its left
function MP(u0, v0, ly) {
  const c = Math.cos(ly), s = Math.sin(ly);
  return (mx, mz) => [u0 - (mx * c + mz * s), v0 + (-mx * s + mz * c)];
}
const FACE = { pv: 0, nv: Math.PI, pu: -Math.PI / 2, nu: Math.PI / 2 }; // facing +v, -v, +u, -u

// ───────────────────────── atlas ─────────────────────────
const AW = 2048;
let atlasTex = null, AC = null, AK = 1;
const R = {};
let ax = 0, ay = 0, arow = 0;
function slot(name, w, h, draw) {
  if (ax + w > AW) { ax = 0; ay += arow; arow = 0; }
  if (ay + h > AW) { R[name] = R.blank || { u0: 0, u1: 0.001, v0: 0, v1: 0.001 }; return; }
  const x = ax, y = ay; ax += w; arow = Math.max(arow, h);
  AC.save(); AC.scale(AK, AK); AC.translate(x, y); AC.beginPath(); AC.rect(0, 0, w, h); AC.clip();
  try { draw(AC, w, h); } catch (e) { /* keep going */ }
  AC.restore();
  const p = 3;
  R[name] = { u0: (x + p) / AW, u1: (x + w - p) / AW, v0: 1 - (y + h - p) / AW, v1: 1 - (y + p) / AW };
}
function T(c, s, x, y, size, color, opts = {}) {
  c.font = `${opts.weight || 700} ${size}px ${opts.font || JP_FONT}`;
  c.fillStyle = color; c.textAlign = opts.align || 'center'; c.textBaseline = opts.base || 'middle';
  if (opts.maxW) { const w = c.measureText(s).width; if (w > opts.maxW) { c.save(); c.translate(x, y); c.scale(opts.maxW / w, 1); c.fillText(s, 0, 0); c.restore(); return; } }
  c.fillText(s, x, y);
}
let seed = 12345; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const yen = n => '¥' + Math.round(n).toLocaleString('en-US');

// ───────────────────────── materials ─────────────────────────
let glowMat = null, screenMat = null, lampMat = null;
const glowBase = 1.15, screenBase = 1.05;
function solidMat(kind, bright = 1, rough = 0.62) { return rooms.litMat(0xffffff, { kind, bright, vertexColors: true, roughness: rough }); }
function atlasMat(kind, bright = 1) { return rooms.litTexMat(atlasTex, { kind, bright, vertexColors: true, roughness: 0.75 }); }

// ───────────────────────── per-room context ─────────────────────────
const CTX = [];      // {room, S, A, GL, LP, X, meshes, spots, calls, tris}
const INFO = {};
function ctxFor(room) {
  const c = { room, S: new Buf(), A: new Buf(), GL: new Buf(), LP: new Buf(), X: new Buf(), SC: new Buf(), meshes: [], spots: [], solids: 0 };
  CTX.push(c); return c;
}
const _w1 = {}, _w2 = {}, _l1 = {};
function solidBox(c, u0, u1, v0, v1, h) {
  const a = rooms.toWorld(c.room, u0, v0, _w1), b = rooms.toWorld(c.room, u1, v1, _w2);
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  if (c.room.upper) c.room.solids.push({ x0, z0, x1, z1 });
  else LAY.addBox(x0, z0, x1, z1, h, 'furn-' + c.room.id);
  c.solids++;
}
function solidCircle(c, u, v, r, h) {
  const a = rooms.toWorld(c.room, u, v, _w1);
  if (c.room.upper) c.room.solids.push({ x0: a.x - r, z0: a.z - r, x1: a.x + r, z1: a.z + r });
  else LAY.addCircle(a.x, a.z, r, h, 'furn-' + c.room.id);
  c.solids++;
}
const wyaw = (c, ly) => rooms.yawIn(c.room) + ly;
function spot(c, kind, u, v, ly, label, jp, extra = {}) {
  const a = rooms.toWorld(c.room, u, v, {});
  const s = LAY.addSpot({ kind, room: c.room.id, x: a.x, z: a.z, y: c.room.y, yaw: wyaw(c, ly), r: extra.r ?? 1.2, label, jp, data: extra.data || {} });
  c.spots.push(s); return s;
}
const PEOPLE = [];
function person(c, u, v, ly, pose, outfit, sd, extra = {}) {
  try {
    const a = rooms.toWorld(c.room, u, v, {});
    const h = peds.spawnStatic?.(a.x, a.z, wyaw(c, ly), { pose, y: c.room.y, look: { outfit, seed: sd }, glance: true, ...extra });
    if (h) PEOPLE.push(h);
    return h || null;
  } catch (e) { return null; }
}
function finish(c) {
  const room = c.room, grp = rooms.group(room), o = rooms.toWorld(room, 0, 0, {}), yaw = rooms.yawIn(room);
  const kind = room.kind, dim = kind === 'skydeck' ? 0.55 : 1;
  const add = (buf, mat, name) => {
    if (!buf.vc) return null;
    const m = rooms.prep(new THREE.Mesh(buf.geo(), mat));
    m.name = 'ib-' + room.id + '-' + name; m.position.set(o.x, room.y, o.z); m.rotation.y = yaw;
    m.updateMatrix(); m.matrixAutoUpdate = false; grp.add(m); c.meshes.push(m); return m;
  };
  add(c.S, solidMat(kind, dim), 'solid');
  add(c.X, rooms.litMat(0xffffff, { kind, bright: 1.7 * dim, vertexColors: true, roughness: 0.22, metalness: 0.1 }), 'gloss');
  add(c.A, atlasMat(kind, dim), 'atlas');
  add(c.GL, glowMat, 'glow');
  add(c.SC, screenMat, 'screen');
  add(c.LP, lampMat, 'lamp');
  c.group = grp; c.origin = o; c.yaw = yaw;
}
function countInfo(c) {
  let calls = 0, tris = 0;
  c.group.traverse(m => { if (m.isMesh) { calls++; const g = m.geometry; const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3; tris += m.isInstancedMesh ? n * m.count : n; } });
  INFO[c.room.id] = { kind: c.room.kind, calls, tris: Math.round(tris), solids: c.solids,
    spots: c.spots.map(s => ({ kind: s.kind, x: +s.x.toFixed(2), z: +s.z.toFixed(2), yaw: +s.yaw.toFixed(2) })) };
}

// ───────────────────────── atlas content ─────────────────────────
function drawAtlas(data) {
  const low = G.quality && G.quality.level === 'low';
  const cv = document.createElement('canvas'); cv.width = cv.height = low ? 1024 : 2048; AK = cv.width / AW;
  AC = cv.getContext('2d'); AC.fillStyle = '#808080'; AC.fillRect(0, 0, cv.width, cv.height);
  ax = ay = arow = 0; seed = 4242;
  // sorted roughly by height so the shelf packer stays tight
  slot('directory', 400, 560, (c, w, h) => {
    c.fillStyle = '#14161a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c9b98a'; c.fillRect(18, 18, w - 36, 3);
    T(c, (data.lobbyJp || '灯タワー') + '  館内案内', w / 2, 52, 30, '#f2efe6', { font: JP_SERIF, maxW: w - 40 });
    T(c, 'DIRECTORY', w / 2, 86, 16, '#c9b98a', { weight: 400 });
    const rows = [['B1', '駐車場', 'Parking'], ['1F', 'ロビー・受付', 'Lobby'], ['2F', '月白歯科クリニック', 'Tsukishiro Dental'],
      ['3-6F', '東雲フレイト', 'Shinonome Freight'], ['7-11F', '灯町総合法律事務所', 'Akarimachi Law'], ['12-16F', '青嵐ソフト', 'Seiran Soft'],
      ['17-20F', '朝凪商事', 'Asanagi Trading'], ['21-23F', '星屑デザイン', 'Hoshikuzu Design'], ['24F', '機械室', 'Plant Room']];
    rows.forEach((r, i) => {
      const y = 128 + i * 44;
      c.fillStyle = 'rgba(255,255,255,0.05)'; if (i % 2) c.fillRect(18, y - 20, w - 36, 40);
      T(c, r[0], 30, y, 18, '#c9b98a', { align: 'left' });
      T(c, r[1], 108, y - 5, 19, '#ece8de', { align: 'left', maxW: 270 });
      T(c, r[2], 108, y + 13, 11, '#8a8678', { align: 'left', weight: 400 });
    });
    const y = 128 + rows.length * 44 + 18;
    c.fillStyle = '#c9a050'; c.fillRect(18, y - 26, w - 36, 52);
    T(c, '25F', 30, y, 20, '#1a1408', { align: 'left' });
    T(c, 'SKY DECK 展望台', 108, y, 24, '#1a1408', { align: 'left', maxW: 270 });
  });
  slot('compass', 512, 512, (c, w) => {
    const cx = w / 2, cy = w / 2;
    c.fillStyle = '#3a2c22'; c.fillRect(0, 0, w, w);
    c.fillStyle = '#b08a4a'; c.beginPath(); c.arc(cx, cy, 250, 0, 7); c.fill();
    c.fillStyle = '#231c18'; c.beginPath(); c.arc(cx, cy, 238, 0, 7); c.fill();
    c.strokeStyle = '#b08a4a'; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, 168, 0, 7); c.stroke();
    for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2, r0 = i % 9 === 0 ? 214 : 226; c.beginPath(); c.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0); c.lineTo(cx + Math.sin(a) * 236, cy - Math.cos(a) * 236); c.stroke(); }
    for (let i = 0; i < 8; i++) { // star
      const a = i / 8 * Math.PI * 2, L = i % 2 ? 105 : 160, wd = i % 2 ? 16 : 24;
      for (const sgn of [-1, 1]) {
        c.fillStyle = (i % 2 ? sgn < 0 : sgn > 0) ? '#e8dcc0' : '#9a7840';
        c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.sin(a) * L, cy - Math.cos(a) * L);
        c.lineTo(cx + Math.sin(a + sgn * 0.5) * wd, cy - Math.cos(a + sgn * 0.5) * wd); c.closePath(); c.fill();
      }
    }
    c.fillStyle = '#b08a4a'; c.beginPath(); c.arc(cx, cy, 10, 0, 7); c.fill();
    const card = [['北', 'N', 0], ['東', 'E', 90], ['南', 'S', 180], ['西', 'W', 270]];
    for (const [jp, en, deg] of card) {
      const a = deg * Math.PI / 180; c.save(); c.translate(cx + Math.sin(a) * 192, cy - Math.cos(a) * 192); c.rotate(a);
      T(c, jp, 0, -8, 30, '#f0e2c0', { font: JP_SERIF }); T(c, en, 0, 16, 14, '#b08a4a'); c.restore();
    }
    for (const lb of data.compassLabels || []) {
      let a = lb.a; c.save(); c.translate(cx + Math.sin(a) * 140, cy - Math.cos(a) * 140);
      let rot = a; if (Math.cos(a) < -0.1) rot += Math.PI; c.rotate(rot);
      T(c, lb.jp, 0, -7, 15, '#f0e2c0', { maxW: 110 }); T(c, lb.en, 0, 9, 9, '#c8a868', { weight: 400, maxW: 110 }); c.restore();
    }
  });
  const banner = (jp, en, col, accent, mark) => (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, col); g.addColorStop(1, '#0a0c10'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = accent; c.fillRect(0, 0, w, 10); c.fillRect(0, h - 10, w, 10);
    c.save(); c.translate(w / 2, 120); c.strokeStyle = accent; c.lineWidth = 7;
    if (mark === 0) { c.beginPath(); c.moveTo(-50, 30); c.quadraticCurveTo(0, -60, 50, -20); c.stroke(); c.beginPath(); c.moveTo(-40, 45); c.quadraticCurveTo(10, -30, 55, 5); c.stroke(); }
    else if (mark === 1) { c.beginPath(); c.arc(0, 0, 46, 0, 7); c.stroke(); c.beginPath(); c.arc(14, 0, 26, 0, 7); c.stroke(); }
    else { c.beginPath(); c.moveTo(-50, 30); c.lineTo(0, -40); c.lineTo(50, 30); c.moveTo(-30, 40); c.lineTo(0, -5); c.lineTo(30, 40); c.stroke(); }
    c.restore();
    c.save(); c.translate(w / 2, 300); T(c, jp, 0, -40, 54, '#ffffff', { font: JP_SERIF, maxW: w - 20 }); T(c, en, 0, 30, 20, accent, { maxW: w - 20 }); c.restore();
    T(c, 'NEW MODEL', w / 2, h - 50, 14, '#c8ccd2', { weight: 400 });
  };
  slot('ban0', 160, 480, banner('風音', 'KAZANE', '#5a1418', '#ff4a3a', 0));
  slot('ban1', 160, 480, banner('オルビス', 'ORBIS-R', '#0e2a5a', '#5ec8ff', 1));
  slot('ban2', 160, 480, banner('剣崎', 'KENZAKI', '#202226', '#d8dce2', 2));
  const poster = (fn) => (c, w, h) => fn(c, w, h);
  slot('posterA', 300, 420, poster((c, w, h) => { // night-train travel poster
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0d1b3e'); g.addColorStop(0.7, '#3a3a78'); g.addColorStop(1, '#e8906a'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f6efd6'; c.beginPath(); c.arc(w * 0.68, 110, 46, 0, 7); c.fill();
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,255,${rnd() * 0.8})`; c.fillRect(rnd() * w, rnd() * 220, 2, 2); }
    c.fillStyle = '#1a1838'; c.beginPath(); c.moveTo(0, 300); c.lineTo(70, 250); c.lineTo(140, 285); c.lineTo(210, 230); c.lineTo(w, 280); c.lineTo(w, h); c.lineTo(0, h); c.fill();
    c.fillStyle = '#ffd890'; for (let i = 0; i < 7; i++) c.fillRect(30 + i * 34, 318, 22, 8);
    c.fillStyle = '#0c0c1c'; c.fillRect(20, 314, 250, 3); c.fillRect(20, 328, 250, 4);
    T(c, '月の坂', w / 2, 368, 40, '#fff6e0', { font: JP_SERIF }); T(c, 'MOON SLOPE  ·  夜行で行こう', w / 2, 400, 13, '#ffe0b8', { weight: 400 });
  }));
  slot('posterB', 300, 420, poster((c, w, h) => { // film-style poster
    c.fillStyle = '#d8462a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f2d24a'; c.beginPath(); c.arc(w / 2, 170, 105, 0, 7); c.fill();
    c.fillStyle = '#1c1410'; // pixel cat
    const px = [[0, 0], [5, 0], [0, 1], [1, 1], [4, 1], [5, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [0, 3], [2, 3], [3, 3], [5, 3], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [1, 5], [2, 5], [3, 5], [4, 5]];
    for (const [x, y] of px) c.fillRect(w / 2 - 66 + x * 22, 110 + y * 22, 22, 22);
    c.fillStyle = '#f2d24a'; c.fillRect(w / 2 - 22, 176, 10, 10); c.fillRect(w / 2 + 22, 176, 10, 10);
    T(c, 'ねこ探偵', w / 2, 320, 46, '#fff4e0'); T(c, 'NEKO DETECTIVE', w / 2, 358, 18, '#1c1410');
    T(c, '近日公開  COMING SOON', w / 2, 396, 12, '#fff4e0', { weight: 400 });
  }));
  slot('bruce', 300, 420, (c, w, h) => { // plain text poster, as a nod to the owner's own app
    c.fillStyle = '#f1ede4'; c.fillRect(0, 0, w, h);
    T(c, 'BRUCE', w / 2, h * 0.4, 84, '#141414', { font: 'Helvetica, Arial, sans-serif', weight: 900, maxW: w - 30 });
    T(c, 'RUN', w / 2, h * 0.62, 84, '#141414', { font: 'Helvetica, Arial, sans-serif', weight: 900, maxW: w - 30 });
  });
  slot('lobbyArt', 640, 400, (c, w, h) => { // ink-wash: enso + strokes, red seal
    c.fillStyle = '#ece4d2'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(120,100,70,${rnd() * 0.05})`; c.fillRect(rnd() * w, rnd() * h, 3, 3); }
    c.strokeStyle = 'rgba(20,18,16,0.88)'; c.lineCap = 'round';
    for (let k = 0; k < 26; k++) { c.lineWidth = 34 - k; c.beginPath(); c.arc(w * 0.36, h * 0.5, 120 + k * 0.4, 0.4 + k * 0.012, 5.6 - k * 0.02); c.stroke(); c.strokeStyle = `rgba(20,18,16,${0.9 - k * 0.03})`; }
    c.strokeStyle = 'rgba(30,28,26,0.7)'; c.lineWidth = 9;
    for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(w * 0.62 + i * 34, 70); c.bezierCurveTo(w * 0.62 + i * 30, 160, w * 0.66 + i * 38, 240, w * 0.6 + i * 40, 330); c.stroke(); }
    c.fillStyle = '#b8262a'; c.fillRect(w - 80, h - 92, 44, 44); T(c, '灯', w - 58, h - 70, 30, '#ece4d2', { font: JP_SERIF });
  });
  const spec = (jp, model, mk, l1, l2, price, accent) => (c, w, h) => {
    c.fillStyle = '#f4f5f6'; c.fillRect(0, 0, w, h); c.fillStyle = accent; c.fillRect(0, 0, w, 44);
    T(c, mk, 14, 23, 18, '#ffffff', { align: 'left' }); T(c, model, w - 12, 23, 14, '#ffffff', { align: 'right', weight: 400 });
    c.strokeStyle = '#2a2c30'; c.lineWidth = 3; c.beginPath(); c.moveTo(24, 130); c.lineTo(50, 104); c.quadraticCurveTo(110, 78, 170, 100); c.lineTo(216, 114); c.lineTo(220, 130); c.closePath(); c.stroke();
    c.beginPath(); c.arc(70, 132, 14, 0, 7); c.stroke(); c.beginPath(); c.arc(184, 132, 14, 0, 7); c.stroke();
    T(c, jp, w / 2, 178, 24, '#16181c', { maxW: w - 20 });
    T(c, l1, 18, 222, 14, '#3a3e44', { align: 'left', weight: 400 }); T(c, l2, 18, 248, 14, '#3a3e44', { align: 'left', weight: 400 });
    c.fillStyle = '#16181c'; c.fillRect(0, h - 62, w, 62); T(c, price, w / 2, h - 31, 26, '#ffffff', { maxW: w - 20 });
  };
  slot('spec0', 240, 340, spec('風音 GT-R8', 'KAZANE', 'KAZANE', '最高出力 640 PS', '0-100 km/h  2.8 s', data.priceA || '¥2,400,000', '#c8262e'));
  slot('spec1', 240, 340, spec('オルビス S-Coupé', 'ORBIS-R', 'ORBIS', '最高出力 410 PS', '0-100 km/h  4.1 s', data.priceB || '¥600,000', '#1a5ab0'));
  slot('spec2', 240, 340, spec('剣崎 RR-1000', 'KENZAKI', 'KENZAKI', '最高出力 210 PS', '乾燥重量 186 kg', data.priceC || '¥350,000', '#2a2c30'));
  slot('chalk', 260, 340, (c, w, h) => {
    c.fillStyle = '#5a3a22'; c.fillRect(0, 0, w, h); c.fillStyle = '#1e2420'; c.fillRect(12, 12, w - 24, h - 24);
    T(c, '本日のおすすめ', w / 2, 46, 24, '#f2efe0'); c.fillStyle = 'rgba(240,240,220,0.5)'; c.fillRect(40, 66, w - 80, 2);
    const L = [['柚子トニック', '¥650'], ['黒糖ジンジャー', '¥700'], ['ほうじ茶ソーダ', '¥600'], ['梅スカッシュ', '¥600']];
    L.forEach(([a, b], i) => { T(c, a, 30, 104 + i * 42, 18, '#f2efe0', { align: 'left', weight: 400 }); T(c, b, w - 30, 104 + i * 42, 18, '#f6d27a', { align: 'right', weight: 400 }); });
    T(c, 'ノンアルコール専門', w / 2, 284, 13, '#9ad0b8', { weight: 400 }); T(c, 'DARTS  ¥500', w / 2, 306, 14, '#f2efe0');
  });
  slot('pic0', 240, 300, (c, w, h) => { // lighthouse sketch
    c.fillStyle = '#e6d8b8'; c.fillRect(0, 0, w, h); c.strokeStyle = '#4a3a28'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(100, 250); c.lineTo(110, 90); c.lineTo(130, 90); c.lineTo(140, 250); c.closePath(); c.stroke();
    c.strokeRect(104, 70, 32, 20); c.beginPath(); c.moveTo(100, 70); c.lineTo(120, 50); c.lineTo(140, 70); c.stroke();
    for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(136, 80); c.lineTo(230, 40 + i * 14); c.stroke(); }
    c.beginPath(); c.moveTo(0, 250); for (let x = 0; x <= w; x += 20) c.quadraticCurveTo(x + 10, 244, x + 20, 250); c.stroke();
    for (let y = 105; y < 250; y += 30) { c.beginPath(); c.moveTo(108, y); c.lineTo(132, y + 8); c.stroke(); }
  });
  slot('pic1', 240, 300, (c, w, h) => { // harbour at night, old photo
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#101828'); g.addColorStop(1, '#283850'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#0a0e16'; c.fillRect(0, 150, w, 30); for (let i = 0; i < 40; i++) { c.fillStyle = rnd() < 0.5 ? '#ffd890' : '#f0f0ff'; c.fillRect(rnd() * w, 140 + rnd() * 30, 3, 3); }
    for (let i = 0; i < 30; i++) { c.fillStyle = 'rgba(255,220,150,0.25)'; c.fillRect(rnd() * w, 190 + rnd() * 100, 2, 6 + rnd() * 10); }
    c.strokeStyle = '#f2ead8'; c.lineWidth = 10; c.strokeRect(0, 0, w, h);
  });
  slot('pic2', 300, 240, (c, w, h) => { // trio silhouettes on amber
    const g = c.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.6); g.addColorStop(0, '#e8a050'); g.addColorStop(1, '#4a2210'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1a0e08';
    c.fillRect(40, 120, 70, 60); c.fillRect(40, 180, 6, 40); c.fillRect(104, 180, 6, 40); // piano
    c.beginPath(); c.arc(130, 110, 12, 0, 7); c.fill(); c.fillRect(124, 122, 14, 50);
    c.beginPath(); c.ellipse(200, 150, 22, 40, 0.1, 0, 7); c.fill(); c.fillRect(198, 70, 4, 80); // bass
    c.beginPath(); c.arc(232, 100, 12, 0, 7); c.fill(); c.fillRect(226, 112, 14, 60);
    T(c, 'LIVE · 毎週金曜', w / 2, h - 22, 14, '#f8e0b0');
  });
  slot('pegboard', 600, 300, (c, w, h) => {
    c.fillStyle = '#7a6448'; c.fillRect(0, 0, w, h); c.fillStyle = '#4a3a28';
    for (let y = 10; y < h; y += 20) for (let x = 10; x < w; x += 20) { c.beginPath(); c.arc(x, y, 2, 0, 7); c.fill(); }
    c.fillStyle = '#b8bcc0'; c.strokeStyle = '#2a2a2a';
    for (let i = 0; i < 9; i++) { const x = 30 + i * 22; c.fillRect(x, 30, 8, 90 - i * 5); c.beginPath(); c.arc(x + 4, 30, 9, 0, 7); c.fill(); c.beginPath(); c.arc(x + 4, 120 - i * 5, 7, 0, 7); c.fill(); }
    for (let i = 0; i < 6; i++) { c.fillStyle = '#d82a2a'; c.fillRect(260 + i * 26, 30, 10, 40); c.fillStyle = '#c8ccd0'; c.fillRect(263 + i * 26, 70, 4, 50); }
    c.fillStyle = '#c8ccd0'; for (let i = 0; i < 12; i++) { c.beginPath(); c.arc(440 + (i % 4) * 34, 40 + ((i / 4) | 0) * 34, 6 + (i % 4) * 2, 0, 7); c.fill(); }
    c.fillStyle = '#2a2c30'; c.fillRect(30, 170, 200, 26); c.fillStyle = '#f0c020'; c.fillRect(40, 176, 40, 14);
    c.fillStyle = '#3a6ab0'; c.fillRect(260, 160, 120, 110); T(c, 'TORQUE', 320, 190, 16, '#fff'); T(c, 'M10 · 45 N·m', 320, 214, 12, '#e0e8ff', { weight: 400 }); T(c, 'M12 · 80 N·m', 320, 234, 12, '#e0e8ff', { weight: 400 });
    c.fillStyle = '#1a1a1a'; for (let i = 0; i < 5; i++) c.fillRect(420 + i * 30, 170, 18, 90);
  });
  slot('rug', 256, 256, (c, w, h) => {
    c.fillStyle = '#6a4e3e'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8c8a8'; c.fillRect(10, 10, w - 20, h - 20); c.fillStyle = '#7a3a2e'; c.fillRect(22, 22, w - 44, h - 44);
    c.strokeStyle = '#d8c8a8'; c.lineWidth = 3; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(40, 50 + i * 40); for (let x = 40; x < w - 40; x += 22) c.lineTo(x + 11, 50 + i * 40 + (x % 44 ? 10 : -10)); c.stroke(); }
  });
  slot('dartboard', 256, 256, (c, w) => {
    const cx = w / 2, cy = w / 2; c.fillStyle = '#141414'; c.fillRect(0, 0, w, w);
    c.beginPath(); c.arc(cx, cy, 126, 0, 7); c.fillStyle = '#101010'; c.fill();
    for (let i = 0; i < 20; i++) {
      const a0 = (i - 0.5) / 20 * Math.PI * 2 - Math.PI / 2, a1 = a0 + Math.PI / 10;
      const ring = (r0, r1, col) => { c.beginPath(); c.arc(cx, cy, r1, a0, a1); c.arc(cx, cy, r0, a1, a0, true); c.closePath(); c.fillStyle = col; c.fill(); };
      const dark = i % 2 === 0;
      ring(10, 100, dark ? '#1a1a1a' : '#e8dcc0'); ring(56, 64, dark ? '#c8262a' : '#1e8a4a'); ring(92, 100, dark ? '#c8262a' : '#1e8a4a');
    }
    c.beginPath(); c.arc(cx, cy, 10, 0, 7); c.fillStyle = '#1e8a4a'; c.fill(); c.beginPath(); c.arc(cx, cy, 4.5, 0, 7); c.fillStyle = '#c8262a'; c.fill();
    const nums = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
    nums.forEach((n, i) => { const a = i / 20 * Math.PI * 2; T(c, '' + n, cx + Math.sin(a) * 113, cy - Math.cos(a) * 113, 13, '#e8e8e8'); });
  });
  slot('turntable', 256, 256, (c, w) => {
    const cx = w / 2; c.fillStyle = '#000'; c.fillRect(0, 0, w, w);
    const g = c.createRadialGradient(cx, cx, 0, cx, cx, 126); g.addColorStop(0, '#16181c'); g.addColorStop(0.9, '#0a0b0d'); g.addColorStop(0.955, '#2a3e56'); g.addColorStop(0.975, '#4e6684');   // dim rim: a bright one read as headlight pools under the cars g.addColorStop(1, '#000');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cx, 127, 0, 7); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.05)'; for (let i = 0; i < 48; i++) { const a = i / 48 * 6.283; c.beginPath(); c.moveTo(cx, cx); c.lineTo(cx + Math.cos(a) * 112, cx + Math.sin(a) * 112); c.stroke(); }
  });
  slot('blinds', 128, 256, (c, w, h) => {
    for (let y = 0; y < h; y += 8) { c.fillStyle = '#f6e2c0'; c.fillRect(0, y, w, 8); c.fillStyle = '#e8cc9c'; c.fillRect(0, y + 5, w, 2); c.fillStyle = '#fff2d0'; c.fillRect(0, y + 7, w, 1); }
    c.fillStyle = 'rgba(120,90,60,0.35)'; c.fillRect(30, 0, 2, h); c.fillRect(96, 0, 2, h);
  });
  slot('brushed', 128, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#8e949a'); g.addColorStop(0.5, '#c4c9ce'); g.addColorStop(1, '#8a9096'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.08})`; c.fillRect(rnd() * w, 0, 1, h); }
  });
  slot('kiosk', 400, 220, (c, w, h) => {
    c.fillStyle = '#16120e'; c.fillRect(0, 0, w, h); T(c, '展望カフェ  SKY CAFÉ', w / 2, 30, 24, '#ffd8a0');
    const L = [['ソフトクリーム', '¥400'], ['ホットコーヒー', '¥300'], ['ゆず茶', '¥350'], ['展望台ポストカード', '¥150']];
    L.forEach(([a, b], i) => { T(c, a, 26, 78 + i * 36, 18, '#f2e8d8', { align: 'left', weight: 400 }); T(c, b, w - 26, 78 + i * 36, 18, '#ffc870', { align: 'right' }); });
  });
  slot('dealerWall', 900, 200, (c, w, h) => {
    c.fillStyle = '#0e1a2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8262e'; c.fillRect(0, h - 22, w, 8);
    T(c, data.dealerJp || '汐見モータース', w * 0.36, 86, 92, '#ffffff', { maxW: w * 0.62 });
    T(c, (data.dealerEn || 'SHIOMI MOTORS').toUpperCase(), w * 0.83, 70, 34, '#7ec8ff', { maxW: w * 0.3 });
    T(c, 'SALES · TUNING', w * 0.83, 118, 22, '#c8d8e8', { weight: 400 });
  });
  slot('monitor', 320, 200, (c, w, h) => {
    c.fillStyle = '#1a1e28'; c.fillRect(0, 0, w, h); c.fillStyle = '#262c3a'; c.fillRect(0, 0, 60, h);
    const cols = ['#7ac8ff', '#f2c870', '#c890ff', '#8ae0a0', '#e8e8f0'];
    for (let i = 0; i < 16; i++) { let x = 70 + (i % 5 === 0 ? 0 : 14 + (i % 3) * 10); for (let k = 0; k < 3; k++) { const L = 20 + rnd() * 60; c.fillStyle = cols[(i + k) % 5]; c.fillRect(x, 10 + i * 11, L, 5); x += L + 6; } }
    c.fillStyle = '#0e1016'; c.fillRect(0, h - 14, w, 14);
  });
  slot('tv', 320, 190, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#3a1a6a'); g.addColorStop(1, '#e05a8a'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.15)'; for (let i = 0; i < 8; i++) { c.beginPath(); c.moveTo(w / 2, 0); c.lineTo(i * 46, h); c.lineTo(i * 46 + 20, h); c.fill(); }
    c.fillStyle = '#1a1028'; c.beginPath(); c.arc(110, 100, 18, 0, 7); c.fill(); c.fillRect(94, 118, 32, 50); c.beginPath(); c.arc(210, 104, 16, 0, 7); c.fill(); c.fillRect(196, 120, 28, 48);
    c.fillStyle = '#f2c020'; c.fillRect(0, h - 40, w, 40); T(c, '深夜クイズ 100問', w / 2, h - 20, 22, '#1a1028');
  });
  slot('tune', 320, 200, (c, w, h) => {
    c.fillStyle = '#0c1014'; c.fillRect(0, 0, w, h); c.strokeStyle = '#1e2a34'; for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    c.strokeStyle = '#ff5a3a'; c.lineWidth = 3; c.beginPath(); for (let x = 0; x < w; x += 4) c.lineTo(x, h - 20 - 130 * Math.sin(Math.min(1, x / w * 1.4) * 1.5)); c.stroke();
    c.strokeStyle = '#4ac8ff'; c.beginPath(); for (let x = 0; x < w; x += 4) c.lineTo(x, h - 20 - 100 * (x / w) * (1.2 - x / w)); c.stroke();
    T(c, 'DYNO  412 PS', 12, 18, 14, '#e8f0f8', { align: 'left' });
  });
  slot('records', 512, 64, (c, w, h) => { let x = 0; while (x < w) { const s = 3 + rnd() * 6; c.fillStyle = `hsl(${rnd() * 360},${30 + rnd() * 40}%,${20 + rnd() * 45}%)`; c.fillRect(x, 0, s, h); c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(x + 1, 10 + rnd() * 30, 1, 10); x += s + 0.6; } });
  slot('books', 512, 64, (c, w, h) => { let x = 0; while (x < w) { const s = 10 + rnd() * 16, top = rnd() * 14; c.fillStyle = '#1c1612'; c.fillRect(x, 0, s + 1, h); c.fillStyle = `hsl(${rnd() * 360},${25 + rnd() * 35}%,${25 + rnd() * 40}%)`; c.fillRect(x, top, s, h - top); c.fillStyle = 'rgba(255,240,210,0.6)'; c.fillRect(x + s * 0.3, top + 8, s * 0.4, 3); c.fillRect(x + s * 0.3, top + 16, s * 0.4, 14); x += s + 1; } });
  const cover = (bg, fg, title, kind) => (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = fg; c.strokeStyle = fg; c.lineWidth = 4;
    if (kind === 0) { c.beginPath(); c.arc(w / 2, h / 2 - 8, 34, 0, 7); c.fill(); } else if (kind === 1) { for (let i = 0; i < 6; i++) c.fillRect(0, 14 + i * 14, w, 6); }
    else if (kind === 2) { c.beginPath(); c.moveTo(10, 90); for (let x = 10; x < w; x += 12) c.lineTo(x, 60 + Math.sin(x / 9) * 14); c.stroke(); } else { c.strokeRect(24, 20, 80, 70); c.beginPath(); c.arc(64, 55, 18, 0, 7); c.stroke(); }
    T(c, title, w / 2, h - 16, 13, fg, { maxW: w - 10 });
  };
  slot('cov0', 128, 128, cover('#1a3a6a', '#f2c870', 'BLUE HOUR', 0));
  slot('cov1', 128, 128, cover('#e8e0d0', '#c8262a', '夜の港', 1));
  slot('cov2', 128, 128, cover('#203a2a', '#e8f0e0', 'SLOW TIDE', 2));
  slot('cov3', 128, 128, cover('#3a1a3a', '#ff8ad8', 'ネオン雨', 3));
  slot('clock', 128, 128, (c, w) => { c.fillStyle = '#2a2a2a'; c.fillRect(0, 0, w, w); c.fillStyle = '#f4f0e8'; c.beginPath(); c.arc(64, 64, 58, 0, 7); c.fill(); c.fillStyle = '#222'; for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; c.fillRect(64 + Math.sin(a) * 48 - 2, 64 - Math.cos(a) * 48 - 2, 4, 4); } c.strokeStyle = '#222'; c.lineWidth = 4; c.beginPath(); c.moveTo(64, 64); c.lineTo(84, 50); c.stroke(); c.lineWidth = 2; c.beginPath(); c.moveTo(64, 64); c.lineTo(60, 18); c.stroke(); });
  slot('calendar', 128, 128, (c, w, h) => { c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8262a'; c.fillRect(0, 0, w, 30); T(c, '12  DEC', w / 2, 15, 16, '#fff'); c.fillStyle = '#555'; for (let i = 0; i < 35; i++) c.fillRect(8 + (i % 7) * 16, 40 + ((i / 7) | 0) * 16, 10, 8); c.strokeStyle = '#c8262a'; c.lineWidth = 2; c.strokeRect(54, 70, 14, 12); });
  slot('curtain', 128, 128, (c, w, h) => { for (let x = 0; x < w; x++) { const k = 0.6 + 0.4 * Math.sin(x / w * Math.PI * 8); c.fillStyle = `rgb(${120 * k | 0},${26 * k | 0},${28 * k | 0})`; c.fillRect(x, 0, 1, h); } T(c, '灯台', w / 2, h / 2, 30, 'rgba(240,210,160,0.8)', { font: JP_SERIF }); });
  slot('barSign', 400, 110, (c, w, h) => { c.fillStyle = '#0a0806'; c.fillRect(0, 0, w, h); c.shadowColor = '#ffb050'; c.shadowBlur = 16; T(c, (data.barJp || '灯台') + '  ' + (data.barEn || 'LIGHTHOUSE').toUpperCase(), w / 2, h / 2, 42, '#ffcf88', { font: JP_SERIF, maxW: w - 20 }); c.shadowBlur = 0; });
  slot('towerSign', 400, 110, (c, w, h) => { c.fillStyle = '#1d1f23'; c.fillRect(0, 0, w, h); T(c, data.lobbyJp || '灯タワー', w / 2, 44, 40, '#f2efe6', { font: JP_SERIF, maxW: w - 20 }); T(c, (data.lobbyEn || 'AKARI TOWER').toUpperCase(), w / 2, 86, 18, '#c9b98a'); });
  slot('reception', 256, 64, (c, w, h) => { c.fillStyle = '#2a201a'; c.fillRect(0, 0, w, h); T(c, '受付  RECEPTION', w / 2, h / 2, 24, '#e8d8b0', { maxW: w - 16 }); });
  slot('indUp', 256, 64, (c, w, h) => { c.fillStyle = '#080808'; c.fillRect(0, 0, w, h); T(c, '▲  1', 70, h / 2, 34, '#ffbf60'); T(c, '展望台', 185, 22, 18, '#ffcf80'); T(c, 'SKY DECK', 185, 46, 12, '#d8a860'); });
  slot('indDn', 256, 64, (c, w, h) => { c.fillStyle = '#080808'; c.fillRect(0, 0, w, h); T(c, '▼  25', 74, h / 2, 34, '#ffbf60'); T(c, '1F', 185, 22, 18, '#ffcf80'); T(c, 'LOBBY', 185, 46, 12, '#d8a860'); });
  slot('call', 64, 128, (c, w, h) => { c.fillStyle = '#2c3034'; c.fillRect(0, 0, w, h); for (const [y, s] of [[40, '▲'], [88, '▼']]) { c.fillStyle = '#ffcf80'; c.beginPath(); c.arc(32, y, 17, 0, 7); c.fill(); T(c, s, 32, y + 1, 16, '#3a2a10'); } });
  slot('scopeLbl', 128, 64, (c, w, h) => { c.fillStyle = '#e8d070'; c.fillRect(0, 0, w, h); T(c, '¥100', w / 2, 22, 22, '#1a1a1a'); T(c, '望遠鏡 2分', w / 2, 48, 13, '#1a1a1a'); });
  slot('score', 128, 128, (c, w, h) => { c.fillStyle = '#1e2420'; c.fillRect(0, 0, w, h); T(c, '301', w / 2, 20, 18, '#f2efe0'); c.fillStyle = 'rgba(240,240,220,0.6)'; c.fillRect(w / 2, 34, 2, 86); T(c, '1P', 32, 46, 14, '#f2efe0'); T(c, '2P', 96, 46, 14, '#f2efe0'); T(c, '241', 32, 74, 14, '#f6d27a', { weight: 400 }); T(c, '187', 96, 74, 14, '#f6d27a', { weight: 400 }); T(c, '162', 32, 98, 14, '#f6d27a', { weight: 400 }); });
  (data.plaques || []).forEach((p, i) => slot('plq' + i, 256, 80, (c, w, h) => {
    c.fillStyle = '#2a2420'; c.fillRect(0, 0, w, h); c.strokeStyle = '#b08a4a'; c.lineWidth = 3; c.strokeRect(4, 4, w - 8, h - 8);
    T(c, '↑', 26, h / 2, 30, '#d8b070'); T(c, p.jp, 52, 30, 22, '#f0e2c0', { align: 'left', maxW: 196 });
    T(c, p.en + (p.km ? '  ·  ' + p.km : ''), 52, 58, 13, '#c8a868', { align: 'left', weight: 400, maxW: 196 });
  }));
  slot('blank', 16, 16, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); });
  atlasTex = new THREE.CanvasTexture(cv); atlasTex.colorSpace = THREE.SRGBColorSpace; atlasTex.anisotropy = 8;
  return ay + arow;
}
function tileTex(draw, size) {
  const N = G.quality && G.quality.level === 'low' ? 128 : 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = N; draw(cv.getContext('2d'), N);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / size, 1 / size); t.anisotropy = 8;
  return t;
}

// ───────────────────────── shared furniture pieces ─────────────────────────
function framedQuad(c, rect, cu, cy, cv, w, h, face, frameCol = 0x1c1814) {
  // frame box (thin) against a wall, then the picture just in front of it
  const fu = -Math.sin(face), fv = Math.cos(face); // facing direction (local)
  const t = 0.025;
  const cu0 = cu - fu * t / 2, cv0 = cv - fv * t / 2;
  bxr(c.S, cu0, cy, cv0, Math.abs(fv) > 0.5 ? w + 0.06 : t, h + 0.06, Math.abs(fv) > 0.5 ? t : w + 0.06, 0, frameCol);
  quad(c.A, rect, cu + fu * 0.002, cy, cv + fv * 0.002, w, h, face);
}
function liftDress(c, uc, vw, dir, up) {
  const V = d => vw + dir * d, face = dir > 0 ? FACE.pv : FACE.nv;
  const lo = (a, b) => Math.min(V(a), V(b)), hi = (a, b) => Math.max(V(a), V(b));
  const stone = 0x6a6660, steel = 0x9aa0a6;
  for (const du of [-1.05, 1.05]) {
    const u = uc + du;
    bx(c.S, u - 0.78, u - 0.62, 0, 2.74, lo(0, 0.09), hi(0, 0.09), stone);
    bx(c.S, u + 0.62, u + 0.78, 0, 2.74, lo(0, 0.09), hi(0, 0.09), stone);
    bx(c.S, u - 0.78, u + 0.78, 2.42, 2.74, lo(0, 0.09), hi(0, 0.09), stone);
    quad(c.A, R.brushed, u - 0.265, 1.15, V(0.083), 0.51, 2.3, face);
    quad(c.A, R.brushed, u + 0.265, 1.15, V(0.083), 0.51, 2.3, face);
    quad(c.GL, up ? R.indUp : R.indDn, u, 2.58, V(0.093), 0.5, 0.125, face);
    bx(c.S, u - 0.62, u + 0.62, 0, 0.018, lo(0.0, 0.3), hi(0.0, 0.3), steel); // threshold plate
  }
  quad(c.GL, R.call, uc, 1.15, V(0.076), 0.16, 0.32, face);
}
function plant(c, u, v, potH, potR, leafH, col = 0x3a6a32) {
  cyl(c.S, u, 0, v, potR, potR * 1.12, potH, 12, 0x3a3836);
  cyl(c.S, u, potH - 0.02, v, potR * 1.02, potR * 1.02, 0.02, 12, 0x2a2018);
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.283 + u, r = potR * 0.55;
    bxr(c.S, u + Math.cos(a) * r, potH + leafH * 0.5, v + Math.sin(a) * r, 0.05, leafH, 0.04, a, 0x4a3a28, 0.18 * Math.cos(a), 0.18 * Math.sin(a));
    sph(c.S, u + Math.cos(a) * r * 1.6, potH + leafH * (0.75 + 0.2 * Math.sin(i * 2.1)), v + Math.sin(a) * r * 1.6, potR * 0.75, leafH * 0.28, potR * 0.75, i % 2 ? col : 0x2e5a2a, 7, false);
  }
}
function stool(c, u, v, h, seatCol) {
  cyl(c.S, u, 0, v, 0.2, 0.18, 0.03, 14, 0x1a1a1a);
  cyl(c.S, u, 0.03, v, 0.025, 0.025, h - 0.06, 6, 0x3a3a3a);
  cyl(c.S, u, h * 0.36, v, 0.11, 0.11, 0.012, 12, 0x6a5a3a);
  cyl(c.S, u, h - 0.05, v, 0.18, 0.18, 0.06, 14, seatCol);
}

// ───────────────────────── APARTMENT ─────────────────────────
let PL = null; // plush shelf instanced mesh
const PLUSH_COL = { luckycat: 0xf4efe6, tanuki: 0x8a6a4a, daruma: 0xd23a2a, onigiri: 0xf2f2ee, ramen: 0xe8b060, keicar: 0x6ac0d8,
  cone: 0xf07a20, nikuman: 0xf3e9d8, ebi: 0xf0a040, tako: 0xe85a4a, kaeru: 0x6ac04a, obake: 0xe8ecf4 };
const PLUSH_SLOTS = [];
function buildApartment(room) {
  const c = ctxFor(room), sh = room.shell || {}, b = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-b.u0, b.u1), V1 = sh.v1 ?? b.v1, H = room.h, hi = G.quality.level !== 'low';
  const oak = 0x9a7350, walnut = 0x5a3e2a, white = 0xe6e2d8, black = 0x1c1c1e;
  // genkan tiles + shoes
  bx(c.S, -0.95, 0.95, 0, 0.022, 0.14, 1.05, 0x6a6660);
  bx(c.S, -0.97, 0.97, 0, 0.03, 1.05, 1.09, 0x7a5a3a);
  if (hi) {
    const shoes = [[1.15, 0.5, 0xf2f2f0], [1.27, 0.52, 0xf2f2f0], [1.45, 0.62, 0x2a2a2c], [1.57, 0.6, 0x2a2a2c], [1.2, 0.85, 0x7a4a2a], [1.32, 0.86, 0x7a4a2a]];
    for (const [u, v, col] of shoes) { bxr(c.S, u, 0.04, v, 0.1, 0.07, 0.27, 0.1 * (u - 1.3), col); bxr(c.S, u, 0.012, v, 0.105, 0.024, 0.28, 0.1 * (u - 1.3), 0xe8e4dc); }
    cyl(c.S, -1.3, 0, 0.55, 0.11, 0.12, 0.45, 10, 0x3a3e44); cylR(c.S, -1.28, 0.55, 0.55, 0.012, 0.85, 5, 0.1, 0, 0.05, 0x1a3a6a); // umbrella stand
  }
  // shoe cabinet (right wall)
  bx(c.S, Hw - 0.38, Hw - 0.01, 0.06, 0.95, 1.45, 2.35, oak);
  bx(c.S, Hw - 0.36, Hw - 0.02, 0, 0.06, 1.47, 2.33, walnut);
  bx(c.S, Hw - 0.385, Hw - 0.375, 0.5, 0.505, 1.47, 2.33, walnut);
  bx(c.S, Hw - 0.39, Hw - 0.38, 0.7, 0.74, 1.88, 1.92, 0xc8c0b0);
  bx(c.S, Hw - 0.3, Hw - 0.12, 0.95, 0.97, 1.6, 1.8, 0x3a3836); // key tray
  if (hi) plant(c, Hw - 0.2, 2.15, 0.12, 0.06, 0.18);
  solidBox(c, Hw - 0.38, Hw, 1.45, 2.35, 0.95);
  // kitchenette strip (right wall)
  const k0 = 2.6, k1 = 4.4, ku = Hw - 0.62;
  bx(c.S, ku + 0.02, Hw - 0.01, 0.08, 0.86, k0, k1, white);
  bx(c.S, ku + 0.06, Hw - 0.01, 0, 0.08, k0, k1, 0x3a3836);
  for (let v = k0 + 0.6; v < k1 - 0.1; v += 0.6) bx(c.S, ku + 0.015, ku + 0.02, 0.1, 0.84, v - 0.004, v + 0.004, 0x9a968e);
  for (let v = k0 + 0.3; v < k1; v += 0.6) bx(c.S, ku + 0.005, ku + 0.015, 0.7, 0.72, v - 0.08, v + 0.08, 0x8a8a8a);
  bx(c.S, ku, Hw - 0.01, 0.86, 0.9, k0 - 0.02, k1 + 0.02, 0x9a968e);
  bx(c.S, ku + 0.1, ku + 0.5, 0.9, 0.905, k0 + 0.2, k0 + 0.7, 0x5a5e62);                     // sink
  cyl(c.S, Hw - 0.12, 0.9, k0 + 0.45, 0.015, 0.015, 0.28, 6, 0xb8bcc0);
  bxr(c.S, Hw - 0.2, 1.17, k0 + 0.45, 0.17, 0.025, 0.025, FACE.pu, 0xb8bcc0);
  bx(c.S, ku + 0.06, Hw - 0.06, 0.9, 0.912, k1 - 0.75, k1 - 0.1, 0x18181a);                 // hob
  for (const v of [k1 - 0.6, k1 - 0.25]) cyl(c.S, ku + 0.3, 0.912, v, 0.09, 0.09, 0.006, 16, 0x3a3a3c);
  cyl(c.S, ku + 0.3, 0.918, k1 - 0.25, 0.12, 0.11, 0.1, 14, 0xb8bcc0);                        // pot
  if (hi) { cyl(c.S, ku + 0.28, 0.9, k0 + 1.0, 0.08, 0.07, 0.2, 12, 0xd8d0c0); cyl(c.S, ku + 0.3, 0.9, k1 - 1.15, 0.12, 0.12, 0.2, 14, 0xf0ece4); cyl(c.S, ku + 0.3, 1.1, k1 - 1.15, 0.1, 0.06, 0.03, 14, 0xd8d4cc); }
  bx(c.S, Hw - 0.35, Hw - 0.01, 1.5, Math.min(2.15, H - 0.1), k0, k1 - 0.8, white);           // upper cabinets
  bx(c.S, Hw - 0.36, Hw - 0.35, 1.52, 2.1, k0 + 0.89, k0 + 0.91, 0x9a968e);
  bx(c.S, Hw - 0.45, Hw - 0.01, 1.62, Math.min(2.0, H - 0.1), k1 - 0.78, k1 - 0.05, 0x3a3e42); // hood
  bx(c.LP, Hw - 0.33, Hw - 0.05, 1.47, 1.49, k0 + 0.05, k1 - 0.85, 0xffe0b0);                 // under-cabinet light
  const f0 = 4.45, f1 = 5.05;                                                                  // fridge
  bx(c.S, Hw - 0.64, Hw - 0.02, 0, 1.45, f0, f1, 0xd0d2d4);
  bx(c.S, Hw - 0.645, Hw - 0.64, 0.9, 0.905, f0 + 0.02, f1 - 0.02, 0x8a8c8e);
  bx(c.S, Hw - 0.67, Hw - 0.645, 0.6, 0.85, f0 + 0.06, f0 + 0.09, 0x9a9c9e); bx(c.S, Hw - 0.67, Hw - 0.645, 0.95, 1.2, f0 + 0.06, f0 + 0.09, 0x9a9c9e);
  bx(c.S, Hw - 0.6, Hw - 0.1, 1.45, 1.73, f0 + 0.05, f1 - 0.05, 0x2a2a2c);                      // microwave
  bx(c.LP, Hw - 0.605, Hw - 0.6, 1.62, 1.66, f0 + 0.08, f0 + 0.16, 0x60ff90);
  if (hi) quad(c.A, R.calendar, Hw - 0.012, 1.42, 5.22, 0.26, 0.26, FACE.nu);
  solidBox(c, ku, Hw, k0, f1, 1.45);
  // wardrobe
  const w0 = 5.4, w1 = 7.0, wh = Math.min(2.05, H - 0.12);
  bx(c.S, Hw - 0.6, Hw - 0.01, 0.05, wh, w0, w1, oak);
  bx(c.S, Hw - 0.58, Hw - 0.02, 0, 0.05, w0 + 0.02, w1 - 0.02, walnut);
  bx(c.S, Hw - 0.605, Hw - 0.6, 0.06, wh - 0.02, (w0 + w1) / 2 - 0.004, (w0 + w1) / 2 + 0.004, walnut);
  for (const v of [(w0 + w1) / 2 - 0.06, (w0 + w1) / 2 + 0.06]) bx(c.S, Hw - 0.63, Hw - 0.605, 0.9, 1.3, v - 0.012, v + 0.012, 0xc8c0b0);
  if (hi) { bx(c.S, Hw - 0.5, Hw - 0.1, wh, wh + 0.22, w0 + 0.1, w0 + 0.6, 0xb89a70); bx(c.S, Hw - 0.45, Hw - 0.1, wh, wh + 0.14, w0 + 0.75, w0 + 1.25, 0x7a8a9a); }
  solidBox(c, Hw - 0.6, Hw, w0, w1, wh);
  spot(c, 'wardrobe', Hw - 1.15, (w0 + w1) / 2, FACE.pu, 'Wardrobe', 'クローゼット');
  // bookshelf (left wall)
  const b0 = 1.5, b1 = 2.5, bu = -Hw + 0.31, bh = 1.8;
  bx(c.S, -Hw + 0.01, bu, 0, 0.03, b0, b1, walnut);
  bx(c.S, -Hw + 0.01, bu, bh - 0.03, bh, b0, b1, walnut);
  bx(c.S, -Hw + 0.01, bu, 0, bh, b0, b0 + 0.025, walnut); bx(c.S, -Hw + 0.01, bu, 0, bh, b1 - 0.025, b1, walnut);
  bx(c.S, -Hw + 0.01, -Hw + 0.02, 0, bh, b0, b1, 0x3a2a1c);
  for (const y of [0.45, 0.9, 1.35]) bx(c.S, -Hw + 0.01, bu, y - 0.02, y, b0, b1, walnut);
  [[0.03, 0.42], [0.45, 0.87], [0.9, 1.3], [1.35, 1.7]].forEach(([y0, y1], i) => {
    const r = R.books, sp = (r.u1 - r.u0) / 4, rr = { u0: r.u0 + sp * i, u1: r.u0 + sp * (i + 1) - 0.0005, v0: r.v0, v1: r.v1 };
    const L = i === 3 ? 0.6 : 0.95;
    quad(c.A, rr, bu - 0.04, (y0 + y0 + (y1 - y0) * 0.92) / 2, b0 + 0.025 + L / 2, L, (y1 - y0) * 0.92, FACE.pu);
  });
  bx(c.S, -Hw + 0.04, bu - 0.05, 1.37, 1.43, b0 + 0.68, b1 - 0.04, 0x8a3a2a); bx(c.S, -Hw + 0.04, bu - 0.05, 1.43, 1.47, b0 + 0.7, b1 - 0.05, 0x2a5a7a);
  solidBox(c, -Hw, bu, b0, b1, bh);
  if (hi) quad(c.A, R.clock, -Hw + 0.012, 2.12, 2.0, 0.28, 0.28, FACE.pu);
  // TV board + TV
  const t0 = 3.05, t1 = 4.55, tu = -Hw + 0.42, tc = (t0 + t1) / 2;
  bx(c.S, -Hw + 0.01, tu, 0.04, 0.42, t0, t1, walnut);
  bx(c.S, -Hw + 0.03, tu - 0.03, 0, 0.04, t0 + 0.03, t1 - 0.03, 0x1a1410);
  bx(c.S, tu, tu + 0.005, 0.08, 0.38, tc - 0.004, tc + 0.004, 0x2a1c12);
  bx(c.S, -Hw + 0.1, -Hw + 0.3, 0.42, 0.47, tc + 0.35, tc + 0.6, 0xe8e8ea); bx(c.LP, -Hw + 0.3, -Hw + 0.302, 0.44, 0.45, tc + 0.4, tc + 0.42, 0x60a0ff); // console
  bx(c.S, -Hw + 0.14, -Hw + 0.26, 0.42, 0.44, tc - 0.12, tc + 0.12, 0x2a2a2a);
  cyl(c.S, -Hw + 0.2, 0.44, tc, 0.025, 0.025, 0.1, 6, 0x2a2a2a);
  bx(c.S, -Hw + 0.17, -Hw + 0.21, 0.53, 1.15, tc - 0.54, tc + 0.54, black);
  quad(c.SC, R.tv, -Hw + 0.212, 0.84, tc, 1.02, 0.58, FACE.pu);
  framedQuad(c, R.bruce, -Hw + 0.03, 1.72, tc, 0.5, 0.7, FACE.pu, 0x141414);
  solidBox(c, -Hw, tu, t0, t1, 0.6);
  // rug, low table, cushion
  fquad(c.A, R.rug, -1.85, tc, 1.6, 2.0, 0, 0.022);
  bx(c.S, -1.85 - 0.81, -1.85 + 0.81, 0, 0.018, tc - 1.01, tc + 1.01, 0x5a3e2e);
  bx(c.S, -2.1, -1.6, 0.33, 0.36, tc - 0.4, tc + 0.4, oak);
  for (const [du, dv] of [[-0.21, -0.36], [0.21, -0.36], [-0.21, 0.36], [0.21, 0.36]]) bx(c.S, -1.85 + du - 0.02, -1.85 + du + 0.02, 0, 0.33, tc + dv - 0.02, tc + dv + 0.02, walnut);
  cyl(c.S, -1.75, 0.36, tc - 0.2, 0.04, 0.045, 0.09, 10, 0xe8e0d0);
  cyl(c.S, -1.9, 0.36, tc + 0.15, 0.05, 0.045, 0.1, 10, 0xd84a2a); cyl(c.S, -1.9, 0.46, tc + 0.15, 0.052, 0.052, 0.008, 10, 0xe8e4dc);
  bxr(c.S, -1.95, 0.365, tc - 0.05, 0.04, 0.012, 0.15, 0.4, black);
  bxr(c.S, -1.15, 0.045, tc, 0.5, 0.08, 0.5, 0.08, 0x8a4a3a);
  solidBox(c, -2.1, -1.6, tc - 0.4, tc + 0.4, 0.45);
  // desk + monitor + lamp + chair
  const d0 = 5.0, d1 = 6.3, du1 = -Hw + 0.62, dc = (d0 + d1) / 2;
  bx(c.S, -Hw + 0.01, du1, 0.7, 0.74, d0, d1, oak);
  for (const v of [d0 + 0.03, d1 - 0.03]) bx(c.S, -Hw + 0.03, du1 - 0.03, 0, 0.7, v - 0.02, v + 0.02, 0x2a2a2a);
  bx(c.S, -Hw + 0.06, -Hw + 0.27, 0.02, 0.46, d0 + 0.1, d0 + 0.32, 0x1c1c1e); bx(c.LP, -Hw + 0.27, -Hw + 0.272, 0.1, 0.4, d0 + 0.12, d0 + 0.13, 0x40a0ff); // PC
  cyl(c.S, -Hw + 0.2, 0.74, dc, 0.08, 0.08, 0.015, 12, 0x2a2a2a); cyl(c.S, -Hw + 0.2, 0.74, dc, 0.015, 0.015, 0.15, 6, 0x2a2a2a);
  bx(c.S, -Hw + 0.16, -Hw + 0.2, 0.86, 1.2, dc - 0.3, dc + 0.3, black);
  quad(c.SC, R.monitor, -Hw + 0.202, 1.03, dc, 0.56, 0.31, FACE.pu);
  bx(c.S, -Hw + 0.32, -Hw + 0.46, 0.74, 0.755, dc - 0.22, dc + 0.22, 0x2a2a2c); bx(c.S, -Hw + 0.36, -Hw + 0.44, 0.74, 0.76, dc + 0.32, dc + 0.38, 0x2a2a2c);
  cyl(c.S, -Hw + 0.42, 0.74, d0 + 0.18, 0.04, 0.035, 0.1, 10, 0x3a6a8a);
  cyl(c.S, -Hw + 0.18, 0.74, d1 - 0.15, 0.07, 0.07, 0.02, 12, 0x2a2a2a);                 // lamp
  bxr(c.S, -Hw + 0.2, 0.95, d1 - 0.18, 0.015, 0.42, 0.015, 0, 0x2a2a2a, 0, -0.25);
  bxr(c.S, -Hw + 0.33, 1.18, d1 - 0.22, 0.015, 0.3, 0.015, 0, 0x2a2a2a, 0, 1.0);
  cyl(c.S, -Hw + 0.44, 1.06, d1 - 0.22, 0.08, 0.035, 0.11, 12, 0x2a2a2a);
  cyl(c.LP, -Hw + 0.44, 1.055, d1 - 0.22, 0.07, 0.07, 0.006, 12, 0xffe2a8, false);
  bx(c.LP, -Hw + 0.25, -Hw + 0.55, 0.742, 0.744, d1 - 0.45, d1 - 0.05, 0x5a4a30);           // pool of light on the desk
  const chU = du1 + 0.32;
  cyl(c.S, chU, 0, dc, 0.26, 0.26, 0.03, 5, 0x1c1c1e); cyl(c.S, chU, 0.03, dc, 0.03, 0.03, 0.42, 6, 0x3a3a3a);
  bxr(c.S, chU, 0.47, dc, 0.46, 0.07, 0.46, 0, 0x2a2e36); bxr(c.S, chU + 0.21, 0.78, dc, 0.06, 0.5, 0.42, 0, 0x2a2e36);
  solidBox(c, -Hw, du1, d0, d1, 0.75); solidCircle(c, chU, dc, 0.26, 0.9);
  framedQuad(c, R.posterB, -Hw + 0.03, 1.68, dc, 0.42, 0.59, FACE.pu, 0xe8e4dc);
  // bed (back-left), duvet rumpled
  const bu0 = -Hw + 0.01, bu1 = -Hw + 1.06, bv0 = V1 - 2.06, bv1 = V1 - 0.01, bcu = (bu0 + bu1) / 2;
  bx(c.S, bu0, bu1, 0.06, 0.22, bv0, bv1, walnut);
  bx(c.S, bu0 + 0.03, bu1 - 0.03, 0, 0.06, bv0 + 0.05, bv1 - 0.05, 0x1a1410);
  bx(c.S, bu0, bu1, 0.06, 0.72, bv1 - 0.06, bv1, walnut);
  bx(c.S, bu0 + 0.03, bu1 - 0.03, 0.22, 0.4, bv0 + 0.03, bv1 - 0.07, 0xece6da);
  bxr(c.S, bcu, 0.46, bv1 - 0.32, 0.62, 0.12, 0.36, 0.06, 0xf0ece4, 0.05);
  bxr(c.S, bcu + 0.02, 0.44, bv0 + 0.75, 1.08, 0.09, 1.2, 0.04, 0xa8b4c4, 0.03, -0.03);
  bxr(c.S, bcu + 0.06, 0.48, bv1 - 0.75, 0.98, 0.12, 0.42, -0.12, 0xa8b4c4, 0.12, 0.06);
  bxr(c.S, bcu - 0.05, 0.52, bv1 - 0.62, 0.7, 0.1, 0.3, 0.22, 0x98a4b4, -0.1, 0.1);
  bxr(c.S, bu1 + 0.03, 0.3, bv0 + 0.9, 0.08, 0.36, 1.1, 0.02, 0xa0acbc, 0, -0.18);
  if (hi) bxr(c.S, bcu + 0.25, 0.505, bv0 + 0.5, 0.3, 0.025, 0.22, 0.6, 0x2a2a2c); // phone / book on the bed
  solidBox(c, bu0, bu1, bv0, bv1, 0.5);
  spot(c, 'bed', bu1 + 0.62, bv0 + 0.95, FACE.nu, 'Sleep', '寝る');
  bx(c.S, bu1 + 0.04, bu1 + 0.46, 0, 0.45, V1 - 0.42, V1 - 0.01, oak);                         // nightstand
  bx(c.S, bu1 + 0.035, bu1 + 0.04, 0.3, 0.32, V1 - 0.3, V1 - 0.14, 0xc8c0b0);
  cyl(c.S, bu1 + 0.25, 0.45, V1 - 0.21, 0.05, 0.06, 0.12, 10, 0x8a7a68);
  cyl(c.LP, bu1 + 0.25, 0.57, V1 - 0.21, 0.11, 0.08, 0.17, 14, 0xffc890, false);
  solidBox(c, bu1 + 0.04, bu1 + 0.46, V1 - 0.42, V1, 0.45);
  framedQuad(c, R.posterA, bcu, 1.38, V1 - 0.03, 0.42, 0.59, FACE.nv, 0x2a2420);
  // plush shelf (back wall)
  const s0 = -1.25, s1 = 1.45;
  for (const y of [1.15, 1.58]) {
    bx(c.S, s0, s1, y - 0.03, y, V1 - 0.22, V1 - 0.01, 0xe8e2d4);
    for (const u of [s0 + 0.2, s1 - 0.2]) bx(c.S, u - 0.015, u + 0.015, y - 0.15, y - 0.03, V1 - 0.16, V1 - 0.01, 0x8a8a8a);
  }
  PLUSH_SLOTS.length = 0;
  for (let i = 0; i < 12; i++) { const row = i < 6 ? 0 : 1, k = i % 6; PLUSH_SLOTS.push({ u: s0 + 0.225 + k * 0.45, y: (row ? 1.58 : 1.15) + 0.065, v: V1 - 0.12, ry: Math.PI + Math.sin(i * 2.7) * 0.25 }); }
  { // review: below the (often empty) plush shelf the back wall was bare: low sideboard with a record player, speakers, books
    const lu0 = s0 + 0.05, lu1 = s1 - 0.72, lh = 0.62;
    bx(c.S, lu0, lu1, 0.06, lh, V1 - 0.42, V1 - 0.01, oak);
    bx(c.S, lu0 + 0.03, lu1 - 0.03, 0, 0.06, V1 - 0.4, V1 - 0.03, walnut);
    for (let k = 1; k < 3; k++) { const u = lu0 + (lu1 - lu0) * k / 3; bx(c.S, u - 0.004, u + 0.004, 0.1, lh - 0.04, V1 - 0.425, V1 - 0.42, walnut); }
    for (const e of [0, 1, 2]) { const u = lu0 + (lu1 - lu0) * (e + 0.5) / 3; bx(c.S, u - 0.06, u + 0.06, lh - 0.12, lh - 0.1, V1 - 0.43, V1 - 0.42, 0xc8c0b0); }
    bx(c.S, lu0 + 0.08, lu0 + 0.26, lh, lh + 0.3, V1 - 0.3, V1 - 0.1, black); cyl(c.S, lu0 + 0.17, lh + 0.08, V1 - 0.31, 0.06, 0.06, 0.012, 12, 0x3a3a3c);
    bx(c.S, lu1 - 0.26, lu1 - 0.08, lh, lh + 0.3, V1 - 0.3, V1 - 0.1, black); cyl(c.S, lu1 - 0.17, lh + 0.08, V1 - 0.31, 0.06, 0.06, 0.012, 12, 0x3a3a3c);
    const tu = (lu0 + lu1) / 2;
    bx(c.S, tu - 0.22, tu + 0.22, lh, lh + 0.09, V1 - 0.38, V1 - 0.06, 0x6a4a30); cyl(c.S, tu - 0.03, lh + 0.09, V1 - 0.22, 0.15, 0.15, 0.008, 24, 0x141414);
    cyl(c.S, tu - 0.03, lh + 0.098, V1 - 0.22, 0.045, 0.045, 0.002, 12, 0xd84a2a, false); bxr(c.S, tu + 0.15, lh + 0.11, V1 - 0.2, 0.012, 0.012, 0.2, 0.3, 0xb8bcc0);
    if (hi) for (let k = 0; k < 6; k++) bxr(c.S, lu0 + 0.36 + k * 0.035, lh + 0.11, V1 - 0.2, 0.03, 0.22 - (k % 3) * 0.02, 0.17, 0, [0x2a4a6a, 0x8a3a2a, 0xe8d8b0, 0x3a5a3a, 0x5a3a6a, 0xd8a040][k]);
    solidBox(c, lu0, lu1, V1 - 0.42, V1, lh);
  }
  if (hi) { cyl(c.S, s1 - 0.4, 0, V1 - 0.3, 0.2, 0.22, 0.34, 14, 0xc8b898); bx(c.S, s1 - 0.55, s1 - 0.25, 0.3, 0.38, V1 - 0.4, V1 - 0.2, 0x8a9ab0); } // laundry basket
  plant(c, Hw - 0.35, V1 - 0.35, 0.36, 0.17, 0.75);
  solidCircle(c, Hw - 0.35, V1 - 0.35, 0.22, 1.0);
  bx(c.S, 1.5, 2.6, H - 0.48, H - 0.18, V1 - 0.24, V1 - 0.01, 0xf0f0ee); bx(c.LP, 2.4, 2.43, H - 0.43, H - 0.41, V1 - 0.245, V1 - 0.24, 0x60ff90); // air-con
  // ceiling lamp
  cyl(c.S, 0, H - 0.08, 4.8, 0.3, 0.3, 0.07, 20, 0xf0ece4, false);
  cyl(c.LP, 0, H - 0.085, 4.8, 0.27, 0.27, 0.006, 20, 0xffd8a0, false);
  // blinds on the street glass, light leaking round them
  const bh0 = 0.18, bh1 = Math.min(H - 0.12, 2.25);
  for (const [ua, ub] of [[-Hw + 0.06, -0.98], [0.98, Hw - 0.06]]) {
    if (ub - ua < 0.2) continue;
    const cu = (ua + ub) / 2, w = ub - ua;
    quad(c.GL, R.blinds, cu, (bh0 + bh1) / 2, 0.28, w, bh1 - bh0, FACE.nv, 0x8a7458);
    quad(c.A, R.blinds, cu, (bh0 + bh1) / 2, 0.285, w, bh1 - bh0, FACE.pv);
    bx(c.S, ua - 0.02, ub + 0.02, bh1, bh1 + 0.06, 0.25, 0.32, 0xe8e2d4);
  }
  finish(c);
  // plush instanced mesh
  const pb = new Buf();
  sph(pb, 0, 0, 0, 0.075, 0.068, 0.064, 0xffffff, 12, false);
  sph(pb, 0.045, 0.06, 0, 0.026, 0.026, 0.02, 0xffffff, 8, false); sph(pb, -0.045, 0.06, 0, 0.026, 0.026, 0.02, 0xffffff, 8, false);
  sph(pb, 0.025, 0.012, 0.058, 0.01, 0.01, 0.008, 0x101010, 6, false); sph(pb, -0.025, 0.012, 0.058, 0.01, 0.01, 0.008, 0x101010, 6, false);
  PL = new THREE.InstancedMesh(pb.geo(), solidMat('apartment', 1.1, 0.9), 12);
  rooms.prep(PL); PL.name = 'ib-plush'; PL.count = 0; PL.position.copy(c.meshes[0].position); PL.rotation.y = c.yaw; PL.frustumCulled = false;
  PL.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(36), 3);
  c.group.add(PL); c.plush = true; APT = c;
}
let APT = null;
const _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pv = new THREE.Vector3(), _ps = new THREE.Vector3(1, 1, 1), _pc = new THREE.Color(), _pe = new THREE.Euler();
export function refreshPlush() {
  if (!PL) return 0;
  let list = null;
  try { list = venues.collection?.('plush'); } catch (e) { list = null; }
  if (!Array.isArray(list)) {
    try { const st = venues.getState?.(); if (st && st.plush) list = Object.keys(st.plush).filter(k => st.plush[k]).map(id => ({ id })); } catch (e) { /* */ }
  }
  const n = Math.min(12, list ? list.length : 0);
  for (let i = 0; i < n; i++) {
    const s = PLUSH_SLOTS[i], id = list[i].id;
    _pq.setFromEuler(_pe.set(0, s.ry, 0)); _pv.set(-s.u, s.y, s.v);
    const k = 1.15 + ((id || '').length % 4) * 0.08; _ps.set(k, k, k);
    _pm.compose(_pv, _pq, _ps); PL.setMatrixAt(i, _pm);
    _pc.setHex(PLUSH_COL[id] ?? 0xd8a0c0); PL.setColorAt(i, _pc);
  }
  PL.count = n; PL.instanceMatrix.needsUpdate = true; if (PL.instanceColor) PL.instanceColor.needsUpdate = true;
  return n;
}

// ───────────────────────── BAR ─────────────────────────
function buildBar(room) {
  const c = ctxFor(room), sh = room.shell || {}, b = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-b.u0, b.u1), V1 = sh.v1 ?? b.v1, H = room.h, hi = G.quality.level !== 'low';
  const wood = 0x3a2416, top = 0x7a4a28, brass = 0xb08a4a;
  // counter on the right (u > 0)
  const cv0 = 1.9, cv1 = Math.min(6.1, V1 - 1.1), cu0 = Math.min(0.45, Hw - 1.55), cu1 = cu0 + 0.5;
  bx(c.S, cu0 + 0.06, cu1, 0.08, 1.0, cv0, cv1, wood);
  bx(c.S, cu0 + 0.1, cu1, 0, 0.08, cv0 + 0.03, cv1 - 0.03, 0x140c08);
  for (let v = cv0 + 0.12; v < cv1 - 0.05; v += 0.16) bx(c.S, cu0 + 0.05, cu0 + 0.065, 0.12, 0.96, v - 0.025, v + 0.025, 0x4a3020);
  bx(c.S, cu0 - 0.1, cu1 + 0.05, 1.0, 1.05, cv0 - 0.05, cv1 + 0.05, top);
  bx(c.S, cu0 - 0.1, cu0 - 0.08, 1.0, 1.05, cv0 - 0.05, cv1 + 0.05, 0x9a6a3a);
  bx(c.S, cu0 - 0.07, cu0 - 0.05, 0.19, 0.22, cv0, cv1, brass);                                      // foot rail
  for (let v = cv0 + 0.3; v < cv1; v += 1.0) bx(c.S, cu0 - 0.06, cu0 + 0.06, 0.19, 0.22, v - 0.015, v + 0.015, brass);
  bx(c.LP, cu0 + 0.04, cu0 + 0.05, 0.08, 0.1, cv0, cv1, 0x6a3a10);                                   // toe-kick glow
  solidBox(c, cu0 - 0.1, cu1 + 0.05, cv0 - 0.05, cv1 + 0.05, 1.05);
  // back counter + back bar
  const bu0 = Hw - 0.46;
  bx(c.S, bu0, Hw - 0.01, 0, 0.9, cv0, cv1, 0x241810);
  bx(c.S, bu0 - 0.02, Hw - 0.01, 0.9, 0.93, cv0, cv1, 0x5a3a22);
  if (hi) for (let i = 0; i < 10; i++) cyl(c.X, bu0 + 0.1 + (i % 2) * 0.12, 0.93, cv0 + 0.3 + (i >> 1) * 0.16, 0.035, 0.04, 0.1, 8, 0xd8e4e8);
  solidBox(c, bu0, Hw, cv0, cv1, 0.95);
  quad(c.LP, R.blank, Hw - 0.012, 1.75, (cv0 + cv1) / 2, cv1 - cv0 - 0.2, 1.2, FACE.nu, 0x7a4012);
  const shelfY = [1.15, 1.55, 1.95];
  for (const y of shelfY) bx(c.S, Hw - 0.2, Hw - 0.012, y - 0.015, y, cv0 + 0.1, cv1 - 0.1, 0x5a4a3a);
  const bc = [0xc87a28, 0x5a8a3a, 0xd8d0b8, 0x7a3a18, 0xa86a20, 0x3a5a2a, 0xe8c070];
  let bi = 0;
  for (const y of shelfY) {
    for (let v = cv0 + 0.18; v < cv1 - 0.15; v += hi ? 0.11 : 0.2) {
      const r = 0.032 + ((bi * 7) % 3) * 0.007, h = 0.2 + ((bi * 5) % 4) * 0.03, col = bc[bi % bc.length], u = Hw - 0.1 + ((bi % 2) ? 0.02 : -0.02);
      cyl(c.X, u, y, v, r, r, h, 8, col, false); cyl(c.X, u, y + h, v, r, 0.012, 0.04, 8, col, false); cyl(c.X, u, y + h + 0.04, v, 0.012, 0.012, 0.06, 6, col, false);
      bi++;
    }
  }
  if (H > 2.75) quad(c.GL, R.barSign, Hw - 0.012, Math.min(2.58, H - 0.23), (cv0 + cv1) / 2, 1.5, 0.41, FACE.nu);
  // stools: 6; the 2nd and 4th are the spots (no collider, the player stands there)
  const sv = []; for (let v = cv0 + 0.35; v < cv1 - 0.2 && sv.length < 6; v += 0.68) sv.push(v);
  const su = cu0 - 0.38;
  sv.forEach((v, i) => { stool(c, su, v, 0.75, 0x5a1e1a); if (i !== 1 && i !== 3) solidCircle(c, su, v, 0.2, 0.77); });
  for (const i of [1, 3]) if (sv[i] !== undefined) spot(c, 'bar-seat', su - 0.22, sv[i], FACE.pu, 'Sit at the bar', 'カウンター', { r: 1.0 });
  // drinks on the counter for the patrons
  for (const i of [0, sv.length - 1]) { cyl(c.X, cu0 + 0.02, 1.05, sv[i], 0.035, 0.04, 0.11, 8, 0xe8a040); cyl(c.S, cu0 + 0.02, 1.05, sv[i], 0.05, 0.05, 0.004, 10, 0xe8e0d0); }
  cyl(c.S, cu0 + 0.15, 1.05, (cv0 + cv1) / 2, 0.07, 0.05, 0.05, 10, 0xd8d0c0);
  // pendants over the counter
  for (let k = 0; k < 3; k++) {
    const v = cv0 + (cv1 - cv0) * (k + 0.5) / 3, u = cu0 + 0.2, y = Math.min(1.95, H - 0.6);
    bx(c.S, u - 0.004, u + 0.004, y + 0.2, H, v - 0.004, v + 0.004, 0x1a1a1a, false);
    cyl(c.S, u, y, v, 0.17, 0.05, 0.22, 16, 0x2a2018, false);
    cyl(c.LP, u, y - 0.005, v, 0.155, 0.155, 0.006, 16, 0xffb060, false);
    sph(c.LP, u, y + 0.03, v, 0.045, 0.045, 0.045, 0xffd090, 8, false);
  }
  // left wall: record cabinet, player, speakers, covers, pictures
  const rv0 = 1.55, rv1 = Math.min(4.25, V1 - 3.0), ru = -Hw + 0.34;
  bx(c.S, -Hw + 0.01, ru, 0.04, 0.95, rv0, rv1, 0x4a3020);
  bx(c.S, -Hw + 0.03, ru - 0.03, 0, 0.04, rv0 + 0.03, rv1 - 0.03, 0x140c08);
  bx(c.S, -Hw + 0.01, ru, 0.47, 0.49, rv0, rv1, 0x4a3020);
  const rr = R.records;
  quad(c.A, { u0: rr.u0, u1: rr.u1, v0: rr.v0, v1: rr.v1 }, ru + 0.002, 0.26, (rv0 + rv1) / 2, rv1 - rv0 - 0.06, 0.38, FACE.pu);
  quad(c.A, { u0: rr.u1, u1: rr.u0, v0: rr.v0, v1: rr.v1 }, ru + 0.002, 0.71, (rv0 + rv1) / 2, rv1 - rv0 - 0.06, 0.4, FACE.pu);
  const pv = rv0 + 0.75;
  bx(c.S, -Hw + 0.05, -Hw + 0.4, 0.95, 1.05, pv - 0.22, pv + 0.22, 0x6a4a2a);
  cyl(c.S, -Hw + 0.2, 1.05, pv - 0.03, 0.15, 0.15, 0.015, 20, 0x111111); cyl(c.S, -Hw + 0.2, 1.066, pv - 0.03, 0.05, 0.05, 0.002, 12, 0xc8262a, false);
  bxr(c.S, -Hw + 0.3, 1.075, pv + 0.08, 0.012, 0.012, 0.22, 0.4, 0xc8c8c8);
  for (const v of [rv0 + 0.2, rv1 - 0.2]) { bx(c.S, -Hw + 0.06, -Hw + 0.3, 0.95, 1.33, v - 0.12, v + 0.12, 0x3a2416); cylR(c.S, -Hw + 0.301, 1.18, v, 0.07, 0.005, 12, 0, 0, Math.PI / 2, 0x1a1a1a); }
  if (H > 2.4) {
    bx(c.S, -Hw + 0.01, -Hw + 0.08, 1.42, 1.44, rv0, rv1, 0x4a3020);
    ['cov0', 'cov1', 'cov2', 'cov3'].forEach((k, i) => { const v = rv0 + 0.25 + i * (rv1 - rv0 - 0.5) / 3; quad(c.A, R[k], -Hw + 0.035, 1.6, v, 0.3, 0.3, FACE.pu); bx(c.S, -Hw + 0.01, -Hw + 0.03, 1.44, 1.76, v - 0.155, v + 0.155, 0x1a1a1a); });
  }
  solidBox(c, -Hw, ru, rv0, rv1, 1.05);
  const pics = [[R.pic0, 0.34, 0.42], [R.pic1, 0.34, 0.42], [R.pic2, 0.4, 0.32]];
  pics.forEach(([r, w, h], i) => { const v = rv1 + 0.55 + i * 0.75; if (v < V1 - 0.6) framedQuad(c, r, -Hw + 0.03, 1.65, v, w, h, FACE.pu, 0x2a1a10); });
  framedQuad(c, R.chalk, -Hw + 0.03, 1.4, 0.95, 0.36, 0.47, FACE.pu, 0x5a3a22);
  // darts on the back wall, throw line 2.37 m out
  const du = -Hw + Math.max(0.85, Hw * 0.42), dy = 1.73;
  bx(c.S, du - 0.38, du + 0.38, dy - 0.4, dy + 0.4, V1 - 0.04, V1 - 0.01, 0x2a1810);
  cylR(c.S, du, dy, V1 - 0.055, 0.25, 0.03, 24, Math.PI / 2, 0, 0, 0x1a1a1a);
  quad(c.A, R.dartboard, du, dy, V1 - 0.072, 0.46, 0.46, FACE.nv);
  quad(c.A, R.score, du + 0.6 < cu0 - 0.1 ? du + 0.62 : du - 0.62, 1.55, V1 - 0.015, 0.3, 0.3, FACE.nv);
  bx(c.S, du - 0.05, du + 0.05, dy + 0.6, dy + 0.66, V1 - 0.35, V1 - 0.01, 0x1a1a1a, false);
  cyl(c.LP, du, dy + 0.585, V1 - 0.3, 0.04, 0.04, 0.01, 10, 0xfff0d0, false);
  bx(c.S, du - 0.4, du + 0.4, 0, 0.025, V1 - 2.37 - 0.02, V1 - 2.37 + 0.02, brass);
  spot(c, 'darts', du, V1 - 2.62, FACE.pv, 'Play darts', 'ダーツ', { r: 1.0 });
  // front: café curtains on the glass, coat stand, plant
  for (const [ua, ub] of [[-Hw + 0.06, -0.98], [0.98, Hw - 0.06]]) {
    if (ub - ua < 0.2) continue;
    const cu = (ua + ub) / 2, w = ub - ua;
    quad(c.A, R.curtain, cu, 0.7, 0.28, w, 1.0, FACE.nv); quad(c.A, R.curtain, cu, 0.7, 0.285, w, 1.0, FACE.pv);
    bx(c.S, ua - 0.02, ub + 0.02, 1.2, 1.22, 0.27, 0.3, brass);
  }
  plant(c, -Hw + 0.35, 0.75, 0.42, 0.16, 0.8); solidCircle(c, -Hw + 0.35, 0.75, 0.2, 1.1);
  if (Hw > 1.45) { cyl(c.S, Hw - 0.35, 0, 0.85, 0.18, 0.18, 0.03, 10, 0x2a1a10); cyl(c.S, Hw - 0.35, 0.03, 0.85, 0.02, 0.02, 1.7, 6, 0x2a1a10); sph(c.S, Hw - 0.28, 1.45, 0.85, 0.16, 0.32, 0.12, 0x3a3e4a, 8); solidCircle(c, Hw - 0.35, 0.85, 0.2, 1.7); }
  finish(c);
  // people: bartender + two seated patrons
  person(c, (cu1 + bu0) / 2 + 0.02, (cv0 + cv1) / 2 + 0.3, FACE.nu, 'counter', 'bartender', 71);
  if (sv[0] !== undefined) person(c, su, sv[0], FACE.pu, 'sit', 'nightW', 72, { seatH: 0.75 });
  if (sv[5] !== undefined) person(c, su, sv[5], FACE.pu, 'sit', 'office', 73, { seatH: 0.75 });
}

// ───────────────────────── DEALER ─────────────────────────
const DISPLAY = [];
function buildDealer(room, data) {
  const c = ctxFor(room), sh = room.shell || {}, b = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-b.u0, b.u1), V1 = sh.v1 ?? b.v1, H = room.h, hi = G.quality.level !== 'low';
  rooms.setFinish(room, { floor: data.darkFloor });
  // turntables + front cars
  const carU = Math.min(4.1, Hw - 2.7), carV = 3.3;
  for (const s of [-1, 1]) {
    fquad(c.GL, R.turntable, s * carU, carV, 5.2, 5.2, 0, 0.02, 0xd0d0d0);
    // ceiling track + spot cans over the car
    bx(c.S, s * carU - 2.2, s * carU + 2.2, H - 0.05, H - 0.01, carV - 1.2 - 0.02, carV - 1.2 + 0.02, 0x2a2c30, false);
    bx(c.S, s * carU - 2.2, s * carU + 2.2, H - 0.05, H - 0.01, carV + 1.2 - 0.02, carV + 1.2 + 0.02, 0x2a2c30, false);
    for (const du of [-1.6, 0, 1.6]) for (const dv of [-1.2, 1.2]) {
      cyl(c.S, s * carU + du, H - 0.22, carV + dv, 0.07, 0.06, 0.17, 10, 0x1c1e22, false);
      cyl(c.LP, s * carU + du, H - 0.225, carV + dv, 0.055, 0.055, 0.006, 10, 0xffffff, false);
    }
    // spec board at the glass corner, facing the street and the room
    const su = s * (Hw - 0.55);
    cyl(c.S, su, 0, 0.75, 0.2, 0.2, 0.02, 12, 0x2a2c30); cyl(c.S, su, 0.02, 0.75, 0.025, 0.025, 0.55, 6, 0x8a8e92);
    bx(c.S, su - 0.33, su + 0.33, 0.55, 1.45, 0.73, 0.77, 0x16181c);
    const rect = s < 0 ? R.spec0 : R.spec1;
    quad(c.A, rect, su, 1.0, 0.728, 0.6, 0.85, FACE.nv); quad(c.A, rect, su, 1.0, 0.772, 0.6, 0.85, FACE.pv);
    solidCircle(c, su, 0.75, 0.3, 1.45);
  }
  // ceiling panels
  for (let v = 1.8; v < V1 - 0.5; v += 2.6) for (let u = -Hw + 1.5; u < Hw - 1; u += 3.2) bx(c.LP, u - 0.6, u + 0.6, H - 0.03, H - 0.01, v - 0.15, v + 0.15, 0xf4f8ff, false);
  // banners on the walls
  const by0 = Math.max(1.9, H - 2.5), by1 = H - 0.25;
  quad(c.GL, R.ban0, -Hw + 0.015, (by0 + by1) / 2, 2.4, 0.75, by1 - by0, FACE.pu, 0xb0b0b0);
  quad(c.GL, R.ban1, -Hw + 0.015, (by0 + by1) / 2, 4.6, 0.75, by1 - by0, FACE.pu, 0xb0b0b0);
  quad(c.GL, R.ban2, Hw - 0.015, (by0 + by1) / 2, 2.4, 0.75, by1 - by0, FACE.nu, 0xb0b0b0);
  // back wall sign
  if (H > 3.4) quad(c.GL, R.dealerWall, 0, H - 0.75, V1 - 0.015, 4.5, 1.0, FACE.nv);
  // sales desk + chairs
  const sd0 = Math.min(0.8, Hw - 4), sd1 = sd0 + 2.4, sv0 = 6.9, sv1 = 7.7, sdc = (sd0 + sd1) / 2;
  bx(c.S, sd0, sd1, 0.72, 0.76, sv0, sv1, 0xf0f0f2);
  bx(c.S, sd0 + 0.02, sd1 - 0.02, 0, 0.72, sv0, sv0 + 0.04, 0x0e1a2a);
  bx(c.S, sd0 + 0.02, sd1 - 0.02, 0.55, 0.6, sv0 - 0.003, sv0, 0xd8262e);
  for (const u of [sd0 + 0.03, sd1 - 0.03]) bx(c.S, u - 0.02, u + 0.02, 0, 0.72, sv0, sv1, 0x0e1a2a);
  bxr(c.S, sdc + 0.5, 0.77, sv1 - 0.3, 0.34, 0.015, 0.24, 0.2, 0x2a2c30);
  bxr(c.S, sdc + 0.5, 0.88, sv1 - 0.18, 0.34, 0.22, 0.015, 0.2, 0x2a2c30, -0.3);
  quad(c.SC, R.tune, sdc + 0.5 - 0.0, 0.88, sv1 - 0.19, 0.3, 0.18, FACE.nv - 0.0); // laptop shows the catalogue
  bx(c.S, sdc - 0.75, sdc - 0.45, 0.76, 0.82, sv0 + 0.2, sv0 + 0.42, 0xd8262e); bx(c.S, sdc - 0.4, sdc - 0.15, 0.76, 0.79, sv0 + 0.25, sv0 + 0.45, 0x1a5ab0);
  for (const u of [sdc - 0.75, sdc + 0.75]) { // guest chairs
    cyl(c.S, u, 0, sv0 - 0.55, 0.22, 0.22, 0.02, 10, 0x8a8e92); cyl(c.S, u, 0.02, sv0 - 0.55, 0.025, 0.025, 0.42, 6, 0x8a8e92);
    bxr(c.S, u, 0.46, sv0 - 0.55, 0.46, 0.06, 0.44, 0, 0x2a2c30); bxr(c.S, u, 0.72, sv0 - 0.8, 0.44, 0.46, 0.05, 0, 0x2a2c30);
    solidCircle(c, u, sv0 - 0.6, 0.24, 0.9);
  }
  cyl(c.S, sdc, 0, sv1 + 0.5, 0.25, 0.25, 0.03, 5, 0x1c1c1e); cyl(c.S, sdc, 0.03, sv1 + 0.5, 0.03, 0.03, 0.42, 6, 0x3a3a3a);
  bxr(c.S, sdc, 0.47, sv1 + 0.5, 0.48, 0.07, 0.48, 0, 0x1c1e22); bxr(c.S, sdc, 0.8, sv1 + 0.76, 0.46, 0.6, 0.06, 0, 0x1c1e22);
  solidBox(c, sd0, sd1, sv0, sv1, 0.8); solidCircle(c, sdc, sv1 + 0.55, 0.28, 0.9);
  spot(c, 'dealer-desk', sdc, sv0 - 0.7, FACE.pv, 'Buy a car', '車を買う');
  // seating corner (right)
  const so0 = 6.3, so1 = 8.1;
  bx(c.S, Hw - 0.85, Hw - 0.02, 0.1, 0.42, so0, so1, 0x2a2e36);
  bx(c.S, Hw - 0.25, Hw - 0.02, 0.42, 0.85, so0, so1, 0x2a2e36);
  bx(c.S, Hw - 0.85, Hw - 0.02, 0.42, 0.62, so0, so0 + 0.15, 0x2a2e36); bx(c.S, Hw - 0.85, Hw - 0.02, 0.42, 0.62, so1 - 0.15, so1, 0x2a2e36);
  bx(c.S, Hw - 0.8, Hw - 0.25, 0.42, 0.5, so0 + 0.17, (so0 + so1) / 2 - 0.01, 0x3a404a); bx(c.S, Hw - 0.8, Hw - 0.25, 0.42, 0.5, (so0 + so1) / 2 + 0.01, so1 - 0.17, 0x3a404a);
  bx(c.S, Hw - 0.85, Hw - 0.02, 0, 0.1, so0 + 0.05, so1 - 0.05, 0x111111);
  bx(c.X, Hw - 1.65, Hw - 1.1, 0.38, 0.4, so0 + 0.4, so1 - 0.4, 0x3a4a52);
  for (const [du, dv] of [[-1.62, 0.43], [-1.13, 0.43], [-1.62, so1 - so0 - 0.43], [-1.13, so1 - so0 - 0.43]]) bx(c.S, Hw + du - 0.015, Hw + du + 0.015, 0, 0.38, so0 + dv - 0.015, so0 + dv + 0.015, 0x8a8e92);
  bx(c.S, Hw - 1.5, Hw - 1.25, 0.4, 0.42, so0 + 0.6, so0 + 0.9, 0xd8262e);
  solidBox(c, Hw - 0.85, Hw, so0, so1, 0.85); solidBox(c, Hw - 1.65, Hw - 1.1, so0 + 0.4, so1 - 0.4, 0.45);
  plant(c, Hw - 0.4, so0 - 0.4, 0.5, 0.22, 1.0); solidCircle(c, Hw - 0.4, so0 - 0.4, 0.26, 1.4);
  // tuning corner at the back
  const tb = V1 - 2.4;
  bx(c.S, -Hw + 0.02, Math.min(3.6, Hw - 2.2), 0, 0.021, tb, V1 - 0.02, 0x4a4c50);
  for (let u = -Hw + 0.1; u < Math.min(3.5, Hw - 2.3); u += 0.4) bx(c.S, u, u + 0.2, 0, 0.024, tb - 0.06, tb, 0xe8b820);
  const wb0 = -1.1, wb1 = 1.1;
  bx(c.S, wb0, wb1, 0.9, 0.95, V1 - 0.72, V1 - 0.02, 0x8a6a48);
  for (const u of [wb0 + 0.04, wb1 - 0.04]) bx(c.S, u - 0.03, u + 0.03, 0, 0.9, V1 - 0.7, V1 - 0.04, 0x4a4e52);
  bx(c.S, wb0 + 0.05, wb1 - 0.05, 0.12, 0.15, V1 - 0.68, V1 - 0.06, 0x4a4e52);
  bx(c.S, wb0 + 0.06, wb0 + 0.6, 0.15, 0.4, V1 - 0.62, V1 - 0.1, 0xc8262a);
  bx(c.S, wb1 - 0.35, wb1 - 0.12, 0.95, 1.08, V1 - 0.62, V1 - 0.48, 0x3a5a8a);                          // vise
  cylR(c.S, wb0 + 0.45, 1.05, V1 - 0.4, 0.1, 0.12, 14, 0, 0, Math.PI / 2, 0xa8acb0);                      // turbo
  cylR(c.S, wb0 + 0.6, 1.05, V1 - 0.4, 0.05, 0.12, 10, 0, 0, Math.PI / 2, 0x6a6e72);
  bxr(c.S, 0.1, 0.96, V1 - 0.45, 0.34, 0.015, 0.24, 0, 0x2a2c30); bxr(c.S, 0.1, 1.07, V1 - 0.33, 0.34, 0.22, 0.015, 0, 0x2a2c30, -0.25);
  quad(c.SC, R.tune, 0.1, 1.07, V1 - 0.345, 0.3, 0.19, FACE.nv);
  quad(c.A, R.pegboard, 0, 1.85, V1 - 0.012, 3.6, 1.75, FACE.nv);
  bx(c.LP, wb0, wb1, 2.73, 2.75, V1 - 0.2, V1 - 0.12, 0xf4f8ff, false);
  for (let i = 0; i < 3; i++) cylR(c.S, -1.4 + i * 1.4, 2.35, V1 - 0.1, 0.22, 0.06, 16, Math.PI / 2, 0, 0, 0x8a8e92);
  solidBox(c, wb0, wb1, V1 - 0.72, V1, 0.95);
  spot(c, 'tuner-desk', 0, V1 - 1.45, FACE.pv, 'Tune your car', 'チューニング');
  const tc0 = 1.55, tc1 = 2.5; // tool chests
  bx(c.S, tc0, tc1, 0.08, 1.0, V1 - 0.68, V1 - 0.02, 0xc8262a);
  for (let y = 0.2; y < 1.0; y += 0.13) bx(c.S, tc0 + 0.03, tc1 - 0.03, y, y + 0.012, V1 - 0.685, V1 - 0.68, 0x8a1a1a);
  bx(c.S, tc0 + 0.05, tc1 - 0.05, 1.0, 1.42, V1 - 0.5, V1 - 0.04, 0xc8262a);
  for (const u of [tc0 + 0.08, tc1 - 0.08]) cyl(c.S, u, 0, V1 - 0.62, 0.05, 0.05, 0.08, 8, 0x1a1a1a);
  bx(c.S, tc1 + 0.08, tc1 + 0.95, 0.08, 1.0, V1 - 0.68, V1 - 0.02, 0x1a4a8a);
  for (let y = 0.2; y < 1.0; y += 0.16) bx(c.S, tc1 + 0.11, tc1 + 0.92, y, y + 0.012, V1 - 0.685, V1 - 0.68, 0x0a2a5a);
  solidBox(c, tc0, tc1 + 0.95, V1 - 0.68, V1, 1.42);
  // tyre rack (right wall)
  const tr0 = Math.max(so1 + 0.4, V1 - 2.9), tr1 = Math.min(V1 - 0.15, Hw * 2 > 12 ? V1 - 1.4 : V1 - 0.15);
  if (tr1 - tr0 > 0.9) {
    for (const y of [0.05, 0.75, 1.45]) bx(c.S, Hw - 0.6, Hw - 0.02, y, y + 0.04, tr0, tr1, 0x3a3e44);
    for (const v of [tr0 + 0.02, tr1 - 0.02]) for (const u of [Hw - 0.58, Hw - 0.04]) bx(c.S, u - 0.02, u + 0.02, 0, 2.1, v - 0.02, v + 0.02, 0x3a3e44);
    for (const y of [0.09, 0.79, 1.49]) for (let v = tr0 + 0.2; v < tr1 - 0.1; v += 0.26) {
      cylR(c.S, Hw - 0.31, y + 0.31, v, 0.31, 0.22, 16, 0, 0, Math.PI / 2, 0x161616);
      cylR(c.S, Hw - 0.31, y + 0.31, v, 0.19, 0.225, 12, 0, 0, Math.PI / 2, 0x8a8e92);
    }
    solidBox(c, Hw - 0.6, Hw, tr0, tr1, 2.1);
  }
  // two-post lift around the tuning bay car
  const hu = -Hw + 2.45, hv = V1 - 1.4;
  for (const dv of [-1.15, 1.15]) { bx(c.S, hu - 0.15, hu + 0.15, 0, Math.min(3.4, H - 0.3), hv + dv - 0.15, hv + dv + 0.15, 0x2a5a9a); solidBox(c, hu - 0.15, hu + 0.15, hv + dv - 0.15, hv + dv + 0.15, 3); }
  bx(c.S, hu - 0.1, hu + 0.1, Math.min(3.4, H - 0.3) - 0.2, Math.min(3.4, H - 0.3), hv - 1.15, hv + 1.15, 0x2a5a9a);
  // brochure stand by the door
  cyl(c.S, -1.45, 0, 1.2, 0.2, 0.2, 0.02, 10, 0x2a2c30); bx(c.S, -1.6, -1.3, 0.02, 1.25, 1.18, 1.22, 0x2a2c30);
  for (let i = 0; i < 4; i++) bxr(c.S, -1.45, 0.45 + i * 0.22, 1.17, 0.22, 0.18, 0.02, 0, [0xd8262e, 0x1a5ab0, 0xf0f0f0, 0x2a2c30][i], -0.2);
  solidCircle(c, -1.45, 1.2, 0.22, 1.25);
  finish(c);
  // display vehicles (real game vehicles)
  const SPEC = vehicles.VEHICLE_SPECS || {};
  const pickT = list => list.find(t => SPEC[t]) || null;
  const place = (type, u, v, du, dv, color) => {
    if (!type || !vehicles.createVehicle) return null;
    try {
      const a = rooms.toWorld(room, u, v, {}), ly = Math.atan2(-du, dv);
      const veh = vehicles.createVehicle(type, a.x, a.z, wyaw(c, ly), { parked: true, color });
      if (veh) { veh.locked = true; veh.owned = true; veh.display = true; veh.showroom = room.id; DISPLAY.push(veh); }
      return veh;
    } catch (e) { return null; }
  };
  place(pickT(['supercar', 'sport']), -carU, carV, -0.5, -0.866, 0xe8e6e0);
  place(pickT(['sport', 'sedan']), carU, carV, 0.5, -0.866, 0x1a3a8a);
  place(pickT(['bike']), -Hw + 1.6, 7.3, 0.707, -0.707, 0xc8262a);
  place(pickT(['hatch', 'kei']), hu, hv, 1, 0, 0xf0c020);
  // people
  person(c, sdc, sv1 + 0.5, FACE.nv, 'sit', 'suit', 81, { seatH: 0.47 });
  person(c, Hw - 0.5, (so0 + so1) / 2 - 0.3, FACE.nu, 'sit', 'casualW', 82, { seatH: 0.45 });
  person(c, tc1 + 0.5, V1 - 1.3, FACE.nu, 'stand', 'casual', 83);
}

// ───────────────────────── LOBBY ─────────────────────────
function buildLobby(room) {
  const c = ctxFor(room), sh = room.shell || {}, b = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-b.u0, b.u1), V1 = sh.v1 ?? b.v1, H = room.h, hi = G.quality.level !== 'low';
  const ls = LAY.SPOTS.find(s => s.kind === 'lift' && s.room === room.id);
  const uc = ls ? rooms.toLocal(room, ls.x, ls.z, {}).u : 0;
  liftDress(c, Math.abs(uc) < 0.3 ? 0 : uc, V1, -1, true);
  // reception desk (right) + guard
  const rd0 = Hw - 2.55, rd1 = Hw - 1.85, rv0 = 3.0, rv1 = Math.min(5.4, V1 - 3.6);
  bx(c.S, rd0, rd1, 0.06, 1.05, rv0, rv1, 0x4a3022);
  bx(c.S, rd0 + 0.05, rd1, 0, 0.06, rv0 + 0.03, rv1 - 0.03, 0x1a1210);
  bx(c.S, rd0 - 0.06, rd1 + 0.02, 1.05, 1.1, rv0 - 0.06, rv1 + 0.06, 0xe8e2d6);
  bx(c.S, rd1, rd1 + 0.4, 0.72, 0.76, rv0, rv1, 0xd8d2c6);
  bx(c.LP, rd0 - 0.01, rd0, 0.07, 0.09, rv0, rv1, 0xffd8a0);
  quad(c.A, R.reception, rd0 - 0.002, 0.78, (rv0 + rv1) / 2, 0.9, 0.225, FACE.nu);
  bx(c.S, rd1 + 0.05, rd1 + 0.08, 0.76, 1.1, (rv0 + rv1) / 2 - 0.25, (rv0 + rv1) / 2 + 0.25, 0x1c1c1e);
  bx(c.S, rd0 + 0.05, rd0 + 0.3, 1.1, 1.12, rv0 + 0.3, rv0 + 0.6, 0x2a3a5a);
  bx(c.S, rd0 + 0.1, rd0 + 0.3, 1.1, 1.16, rv1 - 0.45, rv1 - 0.3, 0x1c1c1e);
  solidBox(c, rd0 - 0.06, rd1 + 0.4, rv0 - 0.06, rv1 + 0.06, 1.1);
  quad(c.GL, R.towerSign, Hw - 0.015, Math.min(2.0, H - 0.6), (rv0 + rv1) / 2, 1.6, 0.44, FACE.nu, 0xb8b8b8);
  // directory board (right wall, near the lifts)
  const dv = Math.min(V1 - 2.2, rv1 + 1.4);
  bx(c.S, Hw - 0.05, Hw - 0.01, 0.85, 2.35, dv - 0.58, dv + 0.58, 0x2a2c30);
  quad(c.GL, R.directory, Hw - 0.052, 1.6, dv, 1.04, 1.45, FACE.nu, 0xc0c0c0);
  // big wall art (left wall) + picture light + benches below
  const av0 = 1.9, av1 = Math.min(6.2, V1 - 2.6), ah0 = 1.15, ah1 = Math.min(ah0 + (av1 - av0) * 0.62, H - 0.45);
  const aw = Math.min(av1 - av0, (ah1 - ah0) * 1.6), am = (av0 + av1) / 2;
  bx(c.S, -Hw + 0.01, -Hw + 0.05, ah0 - 0.05, ah1 + 0.05, am - aw / 2 - 0.05, am + aw / 2 + 0.05, 0x2a2420);
  quad(c.A, R.lobbyArt, -Hw + 0.052, (ah0 + ah1) / 2, am, aw, ah1 - ah0, FACE.pu);
  bx(c.S, -Hw + 0.01, -Hw + 0.16, ah1 + 0.1, ah1 + 0.16, av0 + 0.4, av1 - 0.4, 0x8a8e92);
  bx(c.LP, -Hw + 0.12, -Hw + 0.15, ah1 + 0.095, ah1 + 0.1, av0 + 0.45, av1 - 0.45, 0xfff0d8);
  for (const [v0, v1] of [[av0 + 0.1, (av0 + av1) / 2 - 0.15], [(av0 + av1) / 2 + 0.15, av1 - 0.1]]) {
    bx(c.S, -Hw + 0.08, -Hw + 0.58, 0.38, 0.45, v0, v1, 0x1c1a18);
    for (const v of [v0 + 0.08, v1 - 0.08]) bx(c.S, -Hw + 0.1, -Hw + 0.56, 0, 0.38, v - 0.02, v + 0.02, 0x9aa0a6);
    solidBox(c, -Hw + 0.08, -Hw + 0.58, v0, v1, 0.45);
  }
  // planters flanking the lifts
  for (const s of [-1, 1]) { const u = (Math.abs(uc) < 0.3 ? 0 : uc) + s * 2.55; if (Math.abs(u) < Hw - 0.4) { bx(c.S, u - 0.32, u + 0.32, 0, 0.55, V1 - 0.85, V1 - 0.21, 0x3a3836); plant(c, u, V1 - 0.53, 0.55, 0.2, 1.1, 0x2f6a34); solidBox(c, u - 0.32, u + 0.32, V1 - 0.85, V1 - 0.21, 0.8); } }
  // entrance mat, brass inlay lines, downlights, cove light
  bx(c.S, -0.95, 0.95, 0, 0.022, 0.2, 1.8, 0x2a2826);
  for (const u of [-1.4, 1.4]) bx(c.S, u - 0.02, u + 0.02, 0, 0.016, 1.9, V1 - 1.2, 0xb08a4a);
  for (let v = 2.0; v < V1 - 1; v += 2.2) for (const u of [-Hw * 0.5, 0, Hw * 0.5]) cyl(c.LP, u, H - 0.012, v, 0.09, 0.09, 0.008, 12, 0xfff0d8, false);
  for (const s of [-1, 1]) bx(c.LP, s * (Hw - 0.03) - 0.01, s * (Hw - 0.03) + 0.01, H - 0.08, H - 0.05, 0.6, V1 - 0.3, 0xffe0b0);
  // review: the wall above the lifts and the middle of the floor were empty. Walnut slat band over the lift wall with a
  // light line under it; a round stone planter-bench with a small tree on the left half (clear of the door → lift path).
  if (H > 3.1) {
    const y0 = 2.86, y1 = H - 0.04;
    bx(c.S, -Hw + 0.02, Hw - 0.02, y0, y1, V1 - 0.03, V1 - 0.01, 0x2a2420);
    for (let u = -Hw + 0.1; u < Hw - 0.08; u += 0.13) bx(c.S, u - 0.03, u + 0.03, y0, y1, V1 - 0.07, V1 - 0.03, 0x7a5638);
    bx(c.LP, -Hw + 0.05, Hw - 0.05, y0 - 0.025, y0 - 0.005, V1 - 0.08, V1 - 0.02, 0xffe2b0);
  }
  { const pu = -Math.min(2.45, Hw - 2.0), pv = Math.max(4.3, Math.min(5.2, V1 - 4.0));
    if (Math.abs(pu) > 1.6) {
      cyl(c.S, pu, 0, pv, 0.82, 0.82, 0.4, 28, 0x5a5650);
      cyl(c.S, pu, 0.4, pv, 0.86, 0.86, 0.05, 28, 0x6a4a30);
      cyl(c.S, pu, 0.45, pv, 0.5, 0.52, 0.12, 20, 0x3a3836);
      cyl(c.S, pu, 0.56, pv, 0.48, 0.48, 0.015, 20, 0x2a2018);
      cyl(c.S, pu, 0.56, pv, 0.045, 0.06, 1.1, 7, 0x5a4230);
      if (hi) for (let i = 0; i < 6; i++) { const a = i * 1.047 + 0.3; sph(c.S, pu + Math.cos(a) * 0.32, 1.65 + (i % 3) * 0.16, pv + Math.sin(a) * 0.32, 0.36, 0.3, 0.36, i % 2 ? 0x2f6a34 : 0x3e7a3a, 8, false); }
      sph(c.S, pu, 2.0, pv, 0.42, 0.34, 0.42, 0x34703a, 9, false);
      solidCircle(c, pu, pv, 0.86, 0.45);
    }
  }
  finish(c);
  person(c, Hw - 1.35, (rv0 + rv1) / 2 + 0.2, FACE.nu, 'counter', 'guard', 91);
  person(c, -Hw + 0.33, av0 + 0.6, FACE.pu, 'sit', 'office', 92, { seatH: 0.45 });
  person(c, (Math.abs(uc) < 0.3 ? 0 : uc) - 1.9, V1 - 1.5, FACE.pv, 'phone', 'casualW', 93);
}

// ───────────────────────── SKY DECK ─────────────────────────
function skyData(room) {
  const cx = room.cx, cz = room.cz, out = { labels: [], plaques: [] };
  const D = LAY.DISTRICTS || {}, acc = {};
  for (const bl of LAY.BLOCKS || []) { const a = acc[bl.district] || (acc[bl.district] = { x: 0, z: 0, n: 0 }); a.x += bl.cx; a.z += bl.cz; a.n++; }
  let here = null; try { here = LAY.districtAt(cx, cz).id; } catch (e) { /* */ }
  const targets = [];
  for (const k in acc) { if (k === here || !D[k]) continue; const a = acc[k]; targets.push({ jp: D[k].jp, en: D[k].name, x: a.x / a.n, z: a.z / a.n }); }
  const P = LAY.POI || {};
  if (P.station) targets.push({ jp: P.station.jp || '駅', en: 'Station', x: P.station.x, z: P.station.z, poi: true });
  targets.push({ jp: '運河・高速', en: 'Canal & Expressway', x: cx, z: 268, poi: true });
  for (const t of targets) out.labels.push({ jp: t.jp, en: t.en, a: Math.atan2(t.x - cx, -(t.z - cz)) });
  // plaque targets: points of interest + districts
  const plq = targets.slice();
  for (const k of ['shrine', 'koban', 'hospital', 'ramen', 'garage', 'taxi', 'scramble']) if (P[k]) plq.push({ jp: P[k].jp, en: P[k].name, x: P[k].x, z: P[k].z, poi: true });
  out.targets = plq;
  return out;
}
function buildSkydeck(room, sky) {
  const c = ctxFor(room), sh = room.shell || {}, Tt = sh.T || { x0: room.x0 - 0.3, z0: room.z0 - 0.3, x1: room.x1 + 0.3, z1: room.z1 + 0.3 };
  const core = sh.core || (room.solids && room.solids[0]) || { x0: room.cx - 2, x1: room.cx + 2, z0: room.cz - 2, z1: room.cz + 2 };
  const H = room.h, hi = G.quality.level !== 'low', yIn = rooms.yawIn(room);
  rooms.setFinish(room, { floor: sky.carpet });
  liftDress(c, 0, 0, 1, false);
  const LW = (x, z) => rooms.toLocal(room, x, z, {});
  const bxW = (buf, x0, x1, y0, y1, z0, z1, col) => { const a = LW(x0, z0), b2 = LW(x1, z1); bx(buf, Math.min(a.u, b2.u), Math.max(a.u, b2.u), y0, y1, Math.min(a.v, b2.v), Math.max(a.v, b2.v), col); };
  const solidW = (x0, z0, x1, z1) => { room.solids.push({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1) }); c.solids++; };
  // the four strips between the core and the glass: n = outward normal
  const sides = [
    { n: [0, -1], edge: Tt.z0, coreE: core.z0, a0: Tt.x0, a1: Tt.x1, name: 'N' },
    { n: [0, 1], edge: Tt.z1, coreE: core.z1, a0: Tt.x0, a1: Tt.x1, name: 'S' },
    { n: [-1, 0], edge: Tt.x0, coreE: core.x0, a0: Tt.z0, a1: Tt.z1, name: 'W' },
    { n: [1, 0], edge: Tt.x1, coreE: core.x1, a0: Tt.z0, a1: Tt.z1, name: 'E' },
  ];
  const f = sh.fx !== undefined ? [sh.fx, sh.fz] : [Math.sin(yIn), Math.cos(yIn)];
  for (const s of sides) { s.depth = Math.abs(s.edge - s.coreE); s.lift = s.n[0] === Math.round(f[0]) && s.n[1] === Math.round(f[1]); s.L = s.a1 - s.a0; s.mid = (s.a0 + s.a1) / 2; }
  // point on side s: d = inward distance from the tower edge, t = offset along the side from its middle
  const at = (s, d, t) => s.n[0] === 0 ? [s.mid + t, s.edge - s.n[1] * d] : [s.edge - s.n[0] * d, s.mid + t];
  const outYaw = s => Math.atan2(s.n[0], s.n[1]);
  const kioskSide = sides.filter(s => !s.lift).sort((a, b2) => b2.depth - a.depth)[0];
  const scopeSides = [];
  for (const nm of ['N', 'S']) { const s = sides.find(q => q.name === nm); if (!s.lift) scopeSides.push(s); }
  for (const s of sides) if (scopeSides.length < 3 && !scopeSides.includes(s) && !s.lift) scopeSides.push(s);
  for (const s of sides) if (scopeSides.length < 3 && !scopeSides.includes(s)) scopeSides.push(s);
  // benches facing the glass
  for (const s of sides) {
    const d = 1.85;
    if (s.depth < d + 1.6) continue;
    if (s === kioskSide && s.depth < 5.2) continue;
    const ts = s.lift ? [-Math.min(3.4, s.L * 0.3), Math.min(3.4, s.L * 0.3)] : [s.L * -0.12];
    for (const t of ts) {
      const [x, z] = at(s, d, t), along = s.n[0] === 0, hl = 1.2;
      const x0 = along ? x - hl : x - 0.23, x1 = along ? x + hl : x + 0.23, z0 = along ? z - 0.23 : z - hl, z1 = along ? z + 0.23 : z + hl;
      bxW(c.S, x0, x1, 0.4, 0.45, z0, z1, 0x7a5a3c);
      for (let k = 0; k < 5; k++) { const e = -hl + 0.1 + k * (2 * hl - 0.2) / 4; const [bx0, bz0] = along ? [x + e, z] : [x, z + e]; if (k % 2 === 0) bxW(c.S, bx0 - (along ? 0.03 : 0.2), bx0 + (along ? 0.03 : 0.2), 0, 0.4, bz0 - (along ? 0.2 : 0.03), bz0 + (along ? 0.2 : 0.03), 0x2a2c30); }
      solidW(x0, z0, x1, z1);
    }
  }
  // coin telescopes (three, on different sides) + their spots
  const scopes = [];
  for (const s of scopeSides) {
    const t = s.L * 0.28, [x, z] = at(s, 0.98, t), oy = outYaw(s), l = LW(x, z), ly = oy - yIn;
    const mp = MP(l.u, l.v, ly);
    bxr(c.S, l.u, 0.01, l.v, 0.42, 0.02, 0.42, ly, 0x2a2c30);
    cyl(c.S, l.u, 0, l.v, 0.075, 0.06, 1.02, 10, 0x1f5a5e);
    bxr(c.S, l.u, 1.14, l.v, 0.2, 0.26, 0.18, ly, 0x1f5a5e);
    const [lu, lv] = mp(0, -0.091); quad(c.A, R.scopeLbl, lu, 1.16, lv, 0.12, 0.06, ly + Math.PI);
    bxr(c.S, l.u, 1.32, l.v, 0.26, 0.1, 0.06, ly, 0x1f5a5e);
    for (const mx of [-0.075, 0.075]) {
      const [tu, tv] = mp(mx, 0.04); cylR(c.S, tu, 1.42, tv, 0.068, 0.36, 12, Math.PI / 2 - 0.12, ly, 0, 0x1f5a5e);
      const [eu, ev] = mp(mx, -0.16); cylR(c.S, eu, 1.44, ev, 0.05, 0.06, 10, Math.PI / 2 - 0.12, ly, 0, 0x111111);
      const [fu, fv] = mp(mx, 0.22); cylR(c.S, fu, 1.4, fv, 0.072, 0.02, 12, Math.PI / 2 - 0.12, ly, 0, 0xb08a4a);
    }
    solidW(x - 0.22, z - 0.22, x + 0.22, z + 0.22);
    const [sx, sz] = at(s, 1.75, t), sl = LW(sx, sz);
    spot(c, 'scope', sl.u, sl.v, ly, 'Telescope ¥100', '望遠鏡', { r: 1.0 });
    scopes.push({ s, t });
  }
  // kiosk on the deepest non-lift strip, against the core
  if (kioskSide && kioskSide.depth > 3.4) {
    const s = kioskSide, along = s.n[0] === 0, d0 = s.depth - 0.75, d1 = s.depth - 1.35, hl = 0.95;
    const [x0, z0] = at(s, d1, -hl), [x1, z1] = at(s, d0, hl);
    bxW(c.S, Math.min(x0, x1), Math.max(x0, x1), 0.06, 1.0, Math.min(z0, z1), Math.max(z0, z1), 0x5a3e2a);
    bxW(c.S, Math.min(x0, x1) - 0.04, Math.max(x0, x1) + 0.04, 1.0, 1.04, Math.min(z0, z1) - 0.04, Math.max(z0, z1) + 0.04, 0xd8d0c0);
    solidW(x0, z0, x1, z1);
    const [kx, kz] = at(s, s.depth - 0.02, 0), kl = LW(kx, kz), kly = outYaw(s) - yIn;
    quad(c.GL, R.kiosk, kl.u, 1.85, kl.v, 1.4, 0.77, kly, 0x9a9a9a);
    const [fx2, fz2] = at(s, s.depth - 0.35, hl + 0.5), fl = LW(fx2, fz2);
    bxr(c.S, fl.u, 0.7, fl.v, 0.6, 1.4, 0.6, kly, 0xd8dadc); const [gu, gv] = MP(fl.u, fl.v, kly)(0, 0.302); quad(c.LP, R.blank, gu, 0.85, gv, 0.48, 0.9, kly, 0x2a3440);
    solidW(...at(s, s.depth - 0.65, hl + 0.2), ...at(s, s.depth, hl + 0.8));
    const [px, pz] = at(s, s.depth - 0.42, -0.2), pl = LW(px, pz);
    c.kiosk = { u: pl.u, v: pl.v, ly: kly };
  }
  // compass rose in front of the lift
  const liftSide = sides.find(s => s.lift) || sides[0];
  const cr = clamp(liftSide.depth * 0.26, 0.7, 1.25), cv = Math.min(liftSide.depth - 0.9 - cr, 1.2 + cr);
  fquad(c.A, R.compass, 0, Math.max(cr + 0.3, cv), cr * 2, cr * 2, -yIn, 0.035); // sits a little proud: flush decals lost to the floor here
  // downlights (dim)
  for (const s of sides) for (let k = -2; k <= 2; k++) { const [x, z] = at(s, Math.min(s.depth * 0.5, 2.4), k * s.L * 0.18); const l = LW(x, z); cyl(c.LP, l.u, H - 0.01, l.v, 0.05, 0.05, 0.006, 10, 0x8a6a40, false); }
  c.sky = { sides, scopes, at, outYaw, LW, yIn };
  return c;
}
function finishSkydeck(c) {
  const { sides, at, outYaw, LW, yIn } = c.sky, plq = (SKY && SKY.plaqueAt) || [];
  for (const p of plq) {
    const sd = sides[p.sIdx]; if (!sd) continue; const l = LW(p.x, p.z), ly = outYaw(sd) - yIn, r = R['plq' + p.i]; if (!r) continue;
    bxr(c.S, l.u, 1.1, l.v, 0.36, 0.03, 0.14, ly, 0x2a2420, -0.5);
    const [qu, qv] = MP(l.u, l.v, ly)(0, -0.005); put(c.A, PLANE, -qu, 1.118, qv, 0.32, 0.1, 1, -Math.PI / 2 + 0.5, ly + Math.PI, 0, 0xffffff, r, false);
  }
  finish(c);
  // visitors at the glass (away from the telescopes), and the kiosk clerk
  const looks = [['casualW', 'stand'], ['office', 'phone'], ['student', 'stand']];
  let n = 0;
  for (const s of sides) {
    if (n >= 3) break;
    if (s.lift && sides.length > 3) continue;
    const t = -s.L * 0.36, [x, z] = at(s, 0.95, t), l = LW(x, z);
    person(c, l.u, l.v, outYaw(s) - yIn, looks[n][1], looks[n][0], 101 + n); n++;
  }
  if (c.kiosk) person(c, c.kiosk.u, c.kiosk.v, c.kiosk.ly, 'counter', 'clerk', 110);
}
let SKY = null;

// ───────────────────────── init / update ─────────────────────────
let inited = false, plushT = 0, lastNight = -1, flick = 0, wasVisible = false;
export function init() {
  if (inited) return; inited = true;
  CTX.length = 0; DISPLAY.length = 0; PEOPLE.length = 0; PL = null; APT = null;
  const ROOMS = LAY.ROOMS || [];
  const byKind = k => ROOMS.filter(r => r.kind === k);
  const data = {};
  const bar = byKind('bar')[0], lob = byKind('lobby')[0], dea = byKind('dealer')[0], sky = byKind('skydeck')[0];
  if (bar) { data.barJp = bar.jp; data.barEn = bar.name; }
  if (lob) { data.lobbyJp = lob.jp; data.lobbyEn = lob.name; }
  if (dea) { data.dealerJp = dea.jp; data.dealerEn = dea.name; }
  const price = t => { try { const p = venues.carPrice?.(t); return p ? yen(p) : null; } catch (e) { return null; } };
  data.priceA = price(vehicles.VEHICLE_SPECS?.supercar ? 'supercar' : 'sport'); data.priceB = price('sport'); data.priceC = price('bike');
  // sky deck data first: the compass and plaques are drawn into the atlas
  SKY = sky ? skyData(sky) : null;
  if (SKY) data.compassLabels = SKY.labels;
  let skyC = null;
  // plaques need positions: compute by building the sky deck geometry in two passes (atlas after plaque text is known)
  // pass 1: provisional atlas rects so skydeck building can reference R.* (rebuilt below)
  glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
  screenMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
  lampMat = rooms.litMat(0xffffff, { glow: 2.4, vertexColors: true, roughness: 0.5 });
  if (SKY) { // plaque targets need side geometry: do a dry run of the side layout to fill SKY.plaques
    SKY.plaques = []; dryPlaques(sky, SKY);
    data.plaques = SKY.plaques;
  }
  drawAtlas(data);
  glowMat.map = atlasTex; screenMat.map = atlasTex; glowMat.needsUpdate = screenMat.needsUpdate = true;
  data.darkFloor = tileTex((cx, N) => {
    // review: the old #0e0f12…#1c1e22 tiles rendered as a black void under white walls; a lighter graphite still reads dark
    cx.fillStyle = '#1e2024'; cx.fillRect(0, 0, N, N);
    for (const [x, y] of [[0, 0], [0.5, 0.5], [0.5, 0], [0, 0.5]]) { const g = cx.createLinearGradient(x * N, y * N, (x + 0.5) * N, (y + 0.5) * N); g.addColorStop(0, '#4a4e56'); g.addColorStop(0.5, '#3a3d44'); g.addColorStop(1, '#454950'); cx.fillStyle = g; cx.fillRect(x * N + 1, y * N + 1, N / 2 - 2, N / 2 - 2); }
  }, 2.4);
  if (SKY) SKY.carpet = tileTex((cx, N) => {
    cx.fillStyle = '#1e2230'; cx.fillRect(0, 0, N, N);
    for (let i = 0; i < 1600; i++) { cx.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.06})`; cx.fillRect(Math.random() * N, Math.random() * N, 2, 2); }
    cx.strokeStyle = 'rgba(176,138,74,0.18)'; cx.lineWidth = 2; cx.strokeRect(N * 0.1, N * 0.1, N * 0.8, N * 0.8);
  }, 1.0);
  const build = (fn, room, ...a) => { try { return fn(room, ...a); } catch (e) { console.error('[interiors_b] ' + (room && room.id) + ': ' + (e.stack || e.message)); return null; } };
  for (const r of byKind('apartment')) build(buildApartment, r);
  for (const r of byKind('bar')) build(buildBar, r);
  for (const r of byKind('dealer')) build(buildDealer, r, data);
  for (const r of byKind('lobby')) build(buildLobby, r);
  if (sky) { skyC = build(buildSkydeck, sky, SKY); if (skyC) build(finishSkydeck, skyC); }
  for (const c of CTX) if (c.group) countInfo(c);
  G.on?.('venue', e => { if (e && (e.type === 'win' || e.type === 'buy')) plushT = 0.3; });
  G.on?.('newgame', () => { plushT = 0.5; });
  plushT = 0.5;
}
// The plaque texts depend on the side geometry: replicate the side/offset maths of buildSkydeck to know them up front.
function dryPlaques(room, sky) {
  const sh = room.shell || {}, Tt = sh.T || { x0: room.x0 - 0.3, z0: room.z0 - 0.3, x1: room.x1 + 0.3, z1: room.z1 + 0.3 };
  const sides = [{ n: [0, -1], edge: Tt.z0, a0: Tt.x0, a1: Tt.x1 }, { n: [0, 1], edge: Tt.z1, a0: Tt.x0, a1: Tt.x1 },
    { n: [-1, 0], edge: Tt.x0, a0: Tt.z0, a1: Tt.z1 }, { n: [1, 0], edge: Tt.x1, a0: Tt.z0, a1: Tt.z1 }];
  const used = new Set(); let pi = 0; sky.plaqueAt = [];
  for (const s of sides) {
    s.L = s.a1 - s.a0; s.mid = (s.a0 + s.a1) / 2; const oy = Math.atan2(s.n[0], s.n[1]);
    for (const t of [-s.L * 0.25, s.L * 0.08]) {
      const x = s.n[0] === 0 ? s.mid + t : s.edge - s.n[0] * 0.5, z = s.n[0] === 0 ? s.edge - s.n[1] * 0.5 : s.mid + t;
      let best = null, ba = 0.9;
      for (const tg of sky.targets) { if (used.has(tg)) continue; const d = Math.atan2(tg.x - x, tg.z - z) - oy, a = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); if (a < ba) { ba = a; best = tg; } }
      if (!best) continue;
      used.add(best);
      const dist = Math.hypot(best.x - x, best.z - z);
      sky.plaques.push({ jp: best.jp, en: best.en, km: dist > 60 ? (dist / 1000).toFixed(2) + ' km' : '' });
      sky.plaqueAt.push({ sIdx: sides.indexOf(s), x, z, i: pi++ });
    }
  }
  sky.dry = true;
}
export function update(dt) {
  if (!inited) return;
  const night = G.env ? G.env.night : 1;
  if (Math.abs(night - lastNight) > 0.004) {
    lastNight = night; const k = 0.5 + 0.5 * night;
    if (glowMat) glowMat.color.setScalar(glowBase * k);
    if (screenMat) screenMat.color.setScalar(screenBase * k);
  }
  if (APT && APT.group) {
    const vis = APT.group.visible;
    if (vis) {
      flick += dt;
      if (screenMat) { const k = (0.5 + 0.5 * night) * screenBase * (0.92 + 0.08 * Math.sin(flick * 7.3) * Math.sin(flick * 2.1)); screenMat.color.setScalar(k); }
      if (!wasVisible) plushT = Math.min(plushT, 0.05);
      plushT -= dt;
      if (plushT <= 0) { plushT = 5; refreshPlush(); }
    } else if (plushT > 0) plushT -= dt;
    wasVisible = vis;
    if (!vis && plushT <= 0) { plushT = 5; refreshPlush(); }
  }
}
/** Per room: draw calls, triangles, colliders, spots (filled at init). */
export function stats() { return INFO; }
/** Debug: can a 1.1 m wide body walk from the door (or lift exit) to every spot of my rooms? */
export function checkPaths(width = 1.1) {
  const out = {};
  for (const c of CTX) {
    const room = c.room, rad = width / 2, step = 0.1;
    const blocked = (x, z, r) => {
      if (x < room.x0 + (room.upper ? 0.3 : 0) || x > room.x1 - (room.upper ? 0.3 : 0) || z < room.z0 + (room.upper ? 0.3 : 0) || z > room.z1 - (room.upper ? 0.3 : 0)) {
        if (room.upper) return true;
        const l = rooms.toLocal(room, x, z, _l1); if (!(l.v > -0.5 && l.v < 0.6 && Math.abs(l.u) < 0.85)) return true; // doorway strip
      }
      if (room.upper) { for (const s of room.solids) if (x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r) return true; return false; }
      return LAY.isBlocked(x, z, r, 0.4);
    };
    let sx, sz;
    if (room.upper) { const ls = LAY.SPOTS.find(s => s.kind === 'lift' && s.room === room.id); sx = ls ? ls.x : room.cx; sz = ls ? ls.z : room.cz; }
    else { const a = rooms.toWorld(room, 0, 0.6, {}); sx = a.x; sz = a.z; }
    const x0 = room.x0 - 1, z0 = room.z0 - 1, nx = Math.ceil((room.x1 - room.x0 + 2) / step), nz = Math.ceil((room.z1 - room.z0 + 2) / step);
    const seen = new Uint8Array(nx * nz), q = [];
    const idx = (x, z) => { const i = Math.round((x - x0) / step), j = Math.round((z - z0) / step); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };
    const s0 = idx(sx, sz); const startFree = !blocked(sx, sz, rad);
    if (s0 >= 0) { seen[s0] = 1; q.push(s0); }
    while (q.length) {
      const k = q.pop(), i = k % nx, j = (k / nx) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
        const kk = jj * nx + ii; if (seen[kk]) continue;
        if (blocked(x0 + ii * step, z0 + jj * step, rad)) { seen[kk] = 2; continue; }
        seen[kk] = 1; q.push(kk);
      }
    }
    out[room.id] = { startFree, spots: c.spots.map(s => {
      let ok = false;
      for (let a = 0; a < 16 && !ok; a++) for (const d of [0, 0.2, 0.4, 0.6]) { const k = idx(s.x + Math.cos(a / 16 * 6.283) * d, s.z + Math.sin(a / 16 * 6.283) * d); if (k >= 0 && seen[k] === 1) { ok = true; break; } }
      return { kind: s.kind, reach: ok, standFree: !blocked(s.x, s.z, 0.28) };
    }) };
  }
  return out;
}
export function displayVehicles() { return DISPLAY; }
