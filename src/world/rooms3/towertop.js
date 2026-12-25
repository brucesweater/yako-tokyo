// rooms3/towertop.js — furnishing of the Tokyo Tower TOP DECK (room kind "towertop", 250 m up; shell, glass, rail and lift
// doors are tower.js's). One agent owns this file.
//
// PROGRESS NOTES (round 3)
//   done: room-local frame from the lift spot (p = out of the lift face, q = to your right looking out), faceted mirror
//         ceiling (diamond coffers, LED seams on the ridges) + faceted mirror cladding on the core (one shader: a fake
//         environment — city lights by direction, sky, the orange lattice above, and the floor ring / sill LEDs found by a
//         floor-plane hit), lit compass ring set in the floor with brass ticks + N/E/S/W disks, LED sill strip at the glass,
//         toe light, cove line, height plaque, two coin telescopes (+ scope spots), info panel (heights), map panel (real
//         roads + numbered POIs), souvenir stamp table, TOP DECK sign over the lift, rail guide placards that point at real
//         places, photo-spot floor decal, attendant + two visitors (solids in room.solids), stats().
//   in progress: —
//   not started: —
//
// Draw calls: mirror, LED, static (atlas + vertex colours), backlit (atlas, brighter) = 4. Everything is in world coordinates
// inside rooms.group(room). Animated: two shader uniforms (time, night), updated only while the group is visible.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import { JP_FONT, JP_SERIF } from '../../core/util.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';

let room = null, grp = null, ready = false, t = 0;
const ST = { calls: 0, tris: 0, spots: 0 };
const U = { uT: { value: 0 }, uNight: { value: 1 }, uC: { value: new THREE.Vector2() }, uFloor: { value: 0 }, uSill: { value: 5.4 }, uD: { value: 5.5 } };

/** {calls, tris, spots} for this room. */
export function stats() { return { calls: ST.calls, tris: ST.tris, spots: ST.spots }; }

// ───────────────────────── frame ─────────────────────────
// p: along the outward normal of the lift face (+p = out of the lift, toward the glass); q: to your right as you look out.
let F = { cx: 0, cz: 0, fx: 0, fz: -1, rx: 1, rz: 0 }, Y0 = 250, H = 3.2, D = 5.5, C = 1.6, LEAN = 0.5;
function makeFrame() {
  let fx = 0, fz = -1;
  const lift = layout.SPOTS.find(s => s && s.kind === 'lift' && s.room === room.id);
  if (lift) {
    const dx = lift.x - room.cx, dz = lift.z - room.cz;
    if (Math.abs(dx) > Math.abs(dz)) { fx = Math.sign(dx) || 1; fz = 0; } else { fx = 0; fz = Math.sign(dz) || -1; }
  }
  F = { cx: room.cx, cz: room.cz, fx, fz, rx: -fz, rz: fx };
  Y0 = room.y; H = room.h || 3.2;
  D = Math.min(room.x1 - room.x0, room.z1 - room.z0) / 2;
  const core = (room.data && room.data.core) || (room.solids && room.solids[0]) || null;
  C = core ? Math.min(core.x1 - core.x0, core.z1 - core.z0) / 2 : 1.6;
  LEAN = (room.data && room.data.glassLean) || 0.5;
}
const wx = (p, q) => F.cx + F.fx * p + F.rx * q;
const wz = (p, q) => F.cz + F.fz * p + F.rz * q;
/** yaw (forward = (sin, cos)) of the local direction (dp, dq) */
const yawOf = (dp, dq) => Math.atan2(F.fx * dp + F.rx * dq, F.fz * dp + F.rz * dq);
function solid(p0, p1, q0, q1) {
  const xs = [wx(p0, q0), wx(p1, q1)], zs = [wz(p0, q0), wz(p1, q1)];
  const b = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), tag: 'towertop' };
  if (!room.solids) room.solids = [];
  room.solids.push(b); return b;
}

// ───────────────────────── atlas ─────────────────────────
const AS = 1024;
const CELL = {
  PLAQUE: [0, 0, 512, 320], INFO: [512, 0, 512, 384], MAP: [0, 320, 512, 384], STAMP: [512, 384, 256, 192], SCOPE: [768, 384, 256, 128],
  COMP0: [512, 576, 128, 128], COMP1: [640, 576, 128, 128], COMP2: [768, 576, 128, 128], COMP3: [896, 576, 128, 128],
  PHOTO: [0, 704, 256, 128], SIGN: [256, 704, 256, 64], WHITE: [1008, 1008, 16, 16],
};
for (let k = 0; k < 8; k++) CELL['PL' + k] = [512 + (k % 2) * 256, 704 + Math.floor(k / 2) * 64, 256, 64];
const PLACES = []; // filled before painting: {jp, en, x, z, dist}

function paintAtlas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = AS;
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, AS, AS);
  const font = (w, px, serif) => `${w} ${px}px ${serif ? JP_SERIF : JP_FONT}`;
  const text = (s, x, y, px, col, o = {}) => {
    c.font = font(o.w || 500, px, o.serif); c.fillStyle = col; c.textAlign = o.align || 'center'; c.textBaseline = 'middle';
    if (o.max) { const m = c.measureText(s).width; if (m > o.max) { c.save(); c.translate(x, y); c.scale(o.max / m, 1); c.fillText(s, 0, 0); c.restore(); return; } }
    c.fillText(s, x, y);
  };
  const engr = (s, x, y, px, o = {}) => { text(s, x + 1.5, y + 1.5, px, 'rgba(255,240,190,0.75)', o); text(s, x, y, px, '#3a2808', o); };
  { const [x, y, w, h] = CELL.WHITE; c.fillStyle = '#fff'; c.fillRect(x, y, w, h); }

  { // PLAQUE — engraved brass
    const [x, y, w, h] = CELL.PLAQUE;
    const g = c.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, '#e9c97a'); g.addColorStop(0.45, '#b48a36'); g.addColorStop(0.7, '#d9b766'); g.addColorStop(1, '#a37a2c');
    c.fillStyle = g; c.fillRect(x, y, w, h);
    for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(255,255,255,${0.03 + Math.random() * 0.04})`; c.fillRect(x, y + Math.random() * h, w, 1); }
    c.strokeStyle = '#4a3410'; c.lineWidth = 3; c.strokeRect(x + 12, y + 12, w - 24, h - 24); c.lineWidth = 1.5; c.strokeRect(x + 20, y + 20, w - 40, h - 40);
    engr('東京タワー', x + w / 2, y + 56, 34, { serif: true, w: 600 });
    engr('TOKYO TOWER', x + w / 2, y + 88, 17, { w: 600 });
    engr('250', x + w / 2 - 34, y + 160, 112, { serif: true, w: 700 });
    engr('m', x + w / 2 + 98, y + 180, 54, { serif: true, w: 600 });
    engr('トップデッキ  ·  TOP DECK', x + w / 2, y + 236, 24, { w: 600 });
    engr('地上 250 m  ·  ABOVE GROUND  ·  全高 333 m  ·  1958', x + w / 2, y + 278, 15, { w: 500, max: w - 60 });
  }
  { // INFO — heights compared
    const [x, y, w, h] = CELL.INFO;
    const g = c.createLinearGradient(x, y, x, y + h); g.addColorStop(0, '#101a2e'); g.addColorStop(1, '#070b14'); c.fillStyle = g; c.fillRect(x, y, w, h);
    text('高さくらべ', x + 24, y + 30, 26, '#ffffff', { align: 'left', w: 700 });
    text('HEIGHTS · 東京タワー', x + 170, y + 32, 14, '#9fb4d0', { align: 'left' });
    c.fillStyle = '#ff7a2a'; c.fillRect(x + 24, y + 52, w - 48, 2);
    const gy = y + h - 30, k = (h - 110) / 333, tx = x + 110;
    const Yh = m => gy - m * k;
    // tower silhouette
    c.fillStyle = '#e0501c';
    c.beginPath(); c.moveTo(tx - 52, gy); c.quadraticCurveTo(tx - 14, Yh(120), tx - 4, Yh(250)); c.lineTo(tx - 2, Yh(300)); c.lineTo(tx - 1, Yh(333));
    c.lineTo(tx + 1, Yh(333)); c.lineTo(tx + 2, Yh(300)); c.lineTo(tx + 4, Yh(250)); c.quadraticCurveTo(tx + 14, Yh(120), tx + 52, gy); c.closePath(); c.fill();
    c.fillStyle = '#070b14'; c.beginPath(); c.moveTo(tx - 30, gy); c.quadraticCurveTo(tx, Yh(60), tx + 30, gy); c.fill();
    c.fillStyle = '#f2f2ee'; for (const m of [62, 104, 136, 178, 210]) c.fillRect(tx - 30 * (1 - m / 333) - 4, Yh(m), 2 * (30 * (1 - m / 333) + 4), 3);
    c.fillStyle = '#f2f2ee'; c.fillRect(tx - 17, Yh(154), 34, 9); c.fillRect(tx - 8, Yh(253), 16, 6);
    const mark = (m, jp, en, hot) => {
      const yy = Yh(m); c.strokeStyle = hot ? '#ffd27a' : 'rgba(160,180,210,0.55)'; c.lineWidth = hot ? 2 : 1; c.setLineDash(hot ? [] : [4, 4]);
      c.beginPath(); c.moveTo(tx + 16, yy); c.lineTo(x + 300, yy); c.stroke(); c.setLineDash([]);
      text(m + ' m', x + 206, yy - 11, 15, hot ? '#ffd27a' : '#c8d4e6', { w: 700 });
      text(jp, x + 304, yy - 9, 16, hot ? '#ffd27a' : '#ffffff', { align: 'left', w: 600 });
      text(en, x + 304, yy + 10, 11, hot ? '#ffe2a8' : '#8ea2c0', { align: 'left' });
    };
    mark(333, '頂部', 'TOP OF THE MAST'); mark(250, 'トップデッキ ◀ 現在地', 'TOP DECK · YOU ARE HERE', true);
    mark(150, 'メインデッキ', 'MAIN DECK'); mark(0, '地上', 'GROUND');
    // neighbours (invented city): bars to the right of the ground line
    const bar = (bx, m, jp, en, col) => { c.fillStyle = col; c.fillRect(bx, Yh(m), 26, m * k); text(jp, bx + 13, Yh(m) - 22, 11, '#ffffff', { w: 600 }); text(en + ' ' + m + 'm', bx + 13, Yh(m) - 9, 9, '#8ea2c0'); };
    bar(x + 180, 90, '灯タワー', 'Akari', '#5d7aa8'); bar(x + 236, 34, '汐見病院', 'Shiomi', '#4c6286');
  }
  { // MAP — real roads, numbered places, the tower. Up = the way a reader of the panel faces.
    const [x, y, w, h] = CELL.MAP;
    c.fillStyle = '#081020'; c.fillRect(x, y, w, h);
    text('周辺マップ', x + 22, y + 26, 22, '#ffffff', { align: 'left', w: 700 }); text('AREA MAP', x + 150, y + 28, 13, '#9fb4d0', { align: 'left' });
    c.fillStyle = '#ff7a2a'; c.fillRect(x + 22, y + 46, w - 44, 2);
    // the panel is on the core face opposite the lift: its reader faces +p
    const fX = F.fx, fZ = F.fz, rX = -fZ, rZ = fX;
    const mx = (X, Z) => X * rX + Z * rZ, my = (X, Z) => -(X * fX + Z * fZ);
    const pts = [[-262, -262], [262, -262], [262, 300], [-262, 300]];
    let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (const [X, Z] of pts) { const u = mx(X, Z), v = my(X, Z); a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    const ax = x + 18, ay = y + 60, aw = 300, ah = h - 74, sc = Math.min(aw / (a1 - a0), ah / (b1 - b0));
    const ox = ax + (aw - (a1 - a0) * sc) / 2, oy = ay + (ah - (b1 - b0) * sc) / 2;
    const P = (X, Z) => [ox + (mx(X, Z) - a0) * sc, oy + (my(X, Z) - b0) * sc];
    // water (canal to the south)
    c.fillStyle = '#123257'; c.beginPath(); for (const [i, [X, Z]] of [[-262, 262], [262, 262], [262, 300], [-262, 300]].entries()) { const [u, v] = P(X, Z); i ? c.lineTo(u, v) : c.moveTo(u, v); } c.fill();
    c.fillStyle = '#121c30'; { c.beginPath(); for (const [i, [X, Z]] of [[-255, -255], [255, -255], [255, 255], [-255, 255]].entries()) { const [u, v] = P(X, Z); i ? c.lineTo(u, v) : c.moveTo(u, v); } c.fill(); }
    c.lineCap = 'round';
    const roadW = r => (r.cls === 'avenue' ? 4.5 : r.cls === 'street' ? 3 : 1.8);
    for (const r of layout.XROADS || []) { c.strokeStyle = r.cls === 'avenue' ? '#5f7598' : '#3a4c6a'; c.lineWidth = roadW(r); c.beginPath(); c.moveTo(...P(r.c, -252)); c.lineTo(...P(r.c, 252)); c.stroke(); }
    for (const r of layout.ZROADS || []) { c.strokeStyle = r.cls === 'avenue' ? '#5f7598' : '#3a4c6a'; c.lineWidth = roadW(r); c.beginPath(); c.moveTo(...P(-252, r.c)); c.lineTo(...P(252, r.c)); c.stroke(); }
    // places
    PLACES.forEach((pl, i) => {
      const [u, v] = P(pl.x, pl.z); c.fillStyle = '#ffd27a'; c.beginPath(); c.arc(u, v, 7, 0, Math.PI * 2); c.fill();
      text(String(i + 1), u, v + 0.5, 10, '#1a1206', { w: 800 });
      const ly = y + 72 + i * 36; c.fillStyle = '#ffd27a'; c.beginPath(); c.arc(x + 340, ly, 8, 0, Math.PI * 2); c.fill();
      text(String(i + 1), x + 340, ly + 0.5, 11, '#1a1206', { w: 800 });
      text(pl.jp, x + 354, ly - 6, 14, '#ffffff', { align: 'left', w: 600, max: 150 }); text(pl.en, x + 354, ly + 10, 10, '#8ea2c0', { align: 'left', max: 150 });
    });
    const [tu, tv] = P(F.cx, F.cz);
    c.fillStyle = '#ff5a1c'; c.beginPath(); c.moveTo(tu, tv - 11); c.lineTo(tu - 8, tv + 7); c.lineTo(tu + 8, tv + 7); c.closePath(); c.fill();
    c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.beginPath(); c.arc(tu, tv, 15, 0, Math.PI * 2); c.stroke();
    text('現在地', tu + 20, tv - 4, 12, '#ffffff', { align: 'left', w: 700 }); text('YOU ARE HERE', tu + 20, tv + 10, 9, '#ffb48a', { align: 'left' });
    // north arrow (map up is the reader's facing; north = world -z)
    const nu = mx(0, -1), nv = my(0, -1), ncx = x + 300, ncy = y + h - 30;
    c.strokeStyle = '#ffffff'; c.lineWidth = 2; c.beginPath(); c.moveTo(ncx - nu * 12, ncy - nv * 12); c.lineTo(ncx + nu * 12, ncy + nv * 12); c.stroke();
    text('N', ncx + nu * 22, ncy + nv * 22, 12, '#ffffff', { w: 700 });
  }
  { // STAMP sign
    const [x, y, w, h] = CELL.STAMP;
    c.fillStyle = '#f3ead6'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#c42a26'; c.lineWidth = 5; c.beginPath(); c.arc(x + 70, y + 96, 50, 0, Math.PI * 2); c.stroke();
    c.lineWidth = 2; c.beginPath(); c.arc(x + 70, y + 96, 42, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#c42a26'; c.beginPath(); c.moveTo(x + 52, y + 128); c.quadraticCurveTo(x + 66, y + 96, x + 69, y + 54); c.lineTo(x + 71, y + 54); c.quadraticCurveTo(x + 74, y + 96, x + 88, y + 128); c.closePath(); c.fill();
    c.fillStyle = '#f3ead6'; c.fillRect(x + 60, y + 92, 20, 4); c.fillRect(x + 64, y + 72, 12, 3);
    text('250m', x + 70, y + 136, 11, '#c42a26', { w: 800 });
    text('記念スタンプ', x + 186, y + 64, 22, '#2a1c10', { w: 700, max: 130 });
    text('SOUVENIR STAMP', x + 186, y + 92, 11, '#6a5038', { w: 600 });
    text('ご自由にどうぞ', x + 186, y + 122, 13, '#2a1c10', { w: 500 });
    text('free · one per page', x + 186, y + 142, 10, '#6a5038');
  }
  { // SCOPE label on the coin box
    const [x, y, w, h] = CELL.SCOPE;
    c.fillStyle = '#1b1e23'; c.fillRect(x, y, w, h); c.fillStyle = '#e0501c'; c.fillRect(x, y, 14, h);
    text('望遠鏡', x + 30, y + 34, 30, '#ffffff', { align: 'left', w: 700 }); text('TELESCOPE', x + 32, y + 64, 13, '#a9b2bd', { align: 'left', w: 600 });
    text('¥100 · 40秒', x + 30, y + 98, 22, '#ffc46b', { align: 'left', w: 700 });
    c.fillStyle = '#5a6068'; c.fillRect(x + 200, y + 28, 34, 72); c.fillStyle = '#0b0c0e'; c.fillRect(x + 214, y + 36, 6, 34);
    text('¥', x + 217, y + 86, 16, '#d8dde2', { w: 700 });
  }
  { // compass disks (brass on dark stone)
    const lab = [['北', 'N'], ['東', 'E'], ['南', 'S'], ['西', 'W']];
    for (let k = 0; k < 4; k++) {
      const [x, y, w, h] = CELL['COMP' + k];
      c.fillStyle = '#16181c'; c.fillRect(x, y, w, h);
      c.strokeStyle = '#c9a24a'; c.lineWidth = 4; c.beginPath(); c.arc(x + w / 2, y + h / 2, 58, 0, Math.PI * 2); c.stroke();
      c.lineWidth = 1.5; c.beginPath(); c.arc(x + w / 2, y + h / 2, 51, 0, Math.PI * 2); c.stroke();
      c.fillStyle = '#c9a24a'; c.beginPath(); c.moveTo(x + w / 2, y + 12); c.lineTo(x + w / 2 - 7, y + 24); c.lineTo(x + w / 2 + 7, y + 24); c.fill();
      text(lab[k][0], x + w / 2, y + 60, 46, '#e3bf68', { serif: true, w: 700 });
      text(lab[k][1], x + w / 2, y + 98, 18, '#e3bf68', { w: 700 });
    }
  }
  { // PHOTO spot floor decal
    const [x, y, w, h] = CELL.PHOTO;
    c.fillStyle = '#16181c'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#c9a24a'; c.lineWidth = 2; c.strokeRect(x + 5, y + 5, w - 10, h - 10);
    c.fillStyle = '#c9a24a';
    for (const s of [-1, 1]) { c.beginPath(); c.ellipse(x + 52 + s * 16, y + 70, 11, 26, s * 0.08, 0, Math.PI * 2); c.fill(); c.beginPath(); c.ellipse(x + 52 + s * 16, y + 34, 9, 9, 0, 0, Math.PI * 2); c.fill(); }
    text('撮影スポット', x + 166, y + 52, 22, '#e3bf68', { w: 700, max: 150 });
    text('PHOTO SPOT', x + 166, y + 82, 14, '#e3bf68', { w: 700 });
    text('背景に東京の夜景', x + 166, y + 104, 10, '#a88a48', { max: 150 });
  }
  { // SIGN over the lift
    const [x, y, w, h] = CELL.SIGN;
    c.fillStyle = '#07080a'; c.fillRect(x, y, w, h);
    text('トップデッキ', x + 70, y + 32, 22, '#fff2d8', { w: 700 });
    c.fillStyle = '#e0501c'; c.fillRect(x + 140, y + 14, 2, h - 28);
    text('TOP DECK  250m', x + 200, y + 33, 16, '#ffd9a0', { w: 700, max: 104 });
  }
  PLACES.forEach((pl, k) => { // rail guide placards
    if (k > 7) return;
    const [x, y, w, h] = CELL['PL' + k];
    c.fillStyle = '#efece4'; c.fillRect(x, y, w, h); c.fillStyle = '#e0501c'; c.fillRect(x, y, 6, h);
    c.fillStyle = '#2a2e34'; c.beginPath(); c.arc(x + 24, y + h / 2, 11, 0, Math.PI * 2); c.fill();
    text(String(k + 1), x + 24, y + h / 2 + 1, 13, '#ffd27a', { w: 800 });
    text(pl.jp, x + 42, y + 22, 19, '#1c1f24', { align: 'left', w: 700, max: 150 });
    text(pl.en, x + 42, y + 46, 11, '#5a6068', { align: 'left', w: 500, max: 150 });
    text(pl.dist, x + w - 10, y + h / 2, 15, '#c8401a', { align: 'right', w: 700 });
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.generateMipmaps = true;
  return tex;
}

// ───────────────────────── geometry builders ─────────────────────────
const UNIT = {};
function unitBox() { return UNIT.box || (UNIT.box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed()); }
function unitPlane() { return UNIT.plane || (UNIT.plane = new THREE.PlaneGeometry(1, 1).toNonIndexed()); }
function unitCyl(seg) { const k = 'cyl' + seg; return UNIT[k] || (UNIT[k] = new THREE.CylinderGeometry(1, 1, 1, seg, 1, false).toNonIndexed()); }
function unitDisk(seg) { const k = 'disk' + seg; return UNIT[k] || (UNIT[k] = new THREE.CircleGeometry(1, seg).toNonIndexed()); }
const _m = new THREE.Matrix4(), _n = new THREE.Matrix3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(), _p = new THREE.Vector3();
/** matrix: world position, yaw, pitch (about local x, + tips +Z down), scale */
function M(x, y, z, yaw = 0, pitch = 0, sx = 1, sy = 1, sz = 1, out = new THREE.Matrix4()) {
  _e.set(pitch, yaw, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
  return out.compose(_p, _q, _s);
}
/** local placement: (p, h, q) in the room frame, facing local direction (dp, dq) */
function ML(p, h, q, dp, dq, pitch = 0, sx = 1, sy = 1, sz = 1) { return M(wx(p, q), Y0 + h, wz(p, q), yawOf(dp, dq), pitch, sx, sy, sz); }

class Batch {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; }
  /** append a (non-indexed) unit geometry transformed by m; colour (THREE.Color or hex, may be scaled by k); atlas cell or white */
  add(geo, m, col, cell = null, k = 1) {
    const P = geo.attributes.position, N = geo.attributes.normal, T = geo.attributes.uv;
    _n.getNormalMatrix(m);
    const cc = typeof col === 'number' ? new THREE.Color(col) : col;
    const r = cc.r * k, g = cc.g * k, b = cc.b * k;
    const cl = cell || CELL.WHITE, u0 = cl[0] / AS, u1 = (cl[0] + cl[2]) / AS, vT = 1 - cl[1] / AS, vB = 1 - (cl[1] + cl[3]) / AS;
    const wu = (u0 + u1) / 2, wv = (vT + vB) / 2;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(m); this.p.push(_v.x, _v.y, _v.z);
      _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize(); this.n.push(_v.x, _v.y, _v.z);
      if (cell) this.uv.push(u0 + T.getX(i) * (u1 - u0), vB + T.getY(i) * (vT - vB)); else this.uv.push(wu, wv);
      this.c.push(r, g, b);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere(); return g;
  }
}
/** raw triangle lists for the two shader meshes */
class Tris {
  constructor(extra) { this.p = []; this.n = []; this.x = []; this.k = extra; }
  tri(a, b, c, up, extra) { // a b c world [x,y,z]; up = rough wanted normal [x,y,z]; extra = per-vertex array of k floats
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    if (nx * up[0] + ny * up[1] + nz * up[2] < 0) { const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz; }
    for (const v of [a, b, c]) { this.p.push(v[0], v[1], v[2]); this.n.push(nx, ny, nz); }
    for (let i = 0; i < 3; i++) for (let j = 0; j < this.k; j++) this.x.push(extra[j]);
  }
  quad(a, b, c, d, up, extra) { this.tri(a, b, c, up, extra); this.tri(a, c, d, up, extra); }
}

// ───────────────────────── shaders ─────────────────────────
const LED_GLSL = `
uniform float uT, uNight;
vec3 hue3(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
vec3 ledCol(float a, float r){
  float cyc = mod(uT, 50.0);
  float show = smoothstep(36.0, 38.0, cyc) * (1.0 - smoothstep(48.0, 50.0, cyc));
  float chase = 0.5 + 0.5 * sin(6.2832 * (a * 4.0 - uT * 0.11));
  float pulse = 0.5 + 0.5 * sin(r * 2.4 - uT * 1.1);
  vec3 warm = vec3(1.0, 0.78, 0.52) * (0.6 + 0.4 * (0.5 * chase + 0.5 * pulse));
  vec3 sh = hue3(fract(a + r * 0.07 - uT * 0.06)) * 0.9 + 0.12;
  return mix(warm, sh, show) * (0.45 + 0.55 * uNight);
}`;
function ledMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: U, fog: false,
    vertexShader: `attribute vec3 aL; varying vec3 vL; void main(){ vL = aL; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${LED_GLSL}
varying vec3 vL; // x: angle around the core 0..1, y: radius from the centre, z: brightness
void main(){
  gl_FragColor = vec4(ledCol(vL.x, vL.y) * vL.z, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}
function mirrorMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: U, fog: false,
    vertexShader: `attribute float aS; varying vec3 vN; varying vec3 vW; varying float vS;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vS = aS; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${LED_GLSL}
uniform vec2 uC; uniform float uFloor, uSill, uD;
varying vec3 vN; varying vec3 vW; varying float vS;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec3 V = normalize(vW - cameraPosition), N = normalize(vN), R = reflect(V, N);
  float el = R.y, az = atan(R.x, R.z);
  // up: night sky + the orange-lit lattice above the deck; day: sky
  float lat = smoothstep(0.2, 0.75, el) * (0.55 + 0.45 * step(0.5, fract(az * 5.0 + el * 3.0)));
  vec3 skyN = mix(vec3(0.035, 0.026, 0.04), vec3(0.004, 0.006, 0.018), smoothstep(0.0, 0.5, el)) + vec3(0.6, 0.17, 0.035) * lat;
  vec3 skyD = mix(vec3(0.86, 0.88, 0.9), vec3(0.3, 0.5, 0.86), smoothstep(0.0, 0.6, el)) + vec3(0.5, 0.15, 0.04) * lat;
  vec3 col;
  if (el > 0.0) col = mix(skyD, skyN, uNight);
  else {
    float tt = (uFloor - vW.y) / min(el, -0.001);
    vec2 hp = vW.xz + R.xz * tt - uC;
    float sq = max(abs(hp.x), abs(hp.y));
    if (sq < uD) { // the reflected ray lands on the deck floor: dark polished floor, tile joints, the lit ring, the sill strip
      float rr = length(hp), a = fract(atan(hp.x, hp.y) / 6.2832 + 1.0);
      vec2 tl = abs(fract(hp / 1.2) - 0.5);
      float joint = smoothstep(0.47, 0.5, max(tl.x, tl.y));
      vec3 fl = mix(vec3(0.5, 0.47, 0.43), vec3(0.26, 0.23, 0.2), uNight) * (1.0 - 0.3 * joint);
      fl *= 1.0 - 0.85 * smoothstep(0.03, 0.0, abs(rr - 2.72) - 0.28);       // the dark stone ring
      fl *= 1.0 - 0.8 * smoothstep(uD - 0.75, uD - 0.7, sq);                  // the dark band along the glass
      if (max(abs(hp.x), abs(hp.y)) < uSill * 0.3) fl = vec3(0.09, 0.05, 0.03); // under the core: its copper cladding
      float ring = smoothstep(0.08, 0.0, abs(rr - 2.72));
      float sill = smoothstep(0.06, 0.0, abs(sq - uSill));
      col = fl + ledCol(a, rr) * (ring * 1.3 + sill * 0.6);
    } else { // through the glass: the city at night (lights by direction), haze by day
      vec2 g = vec2(az * 90.0, el * 240.0), cell = floor(g), f = fract(g) - 0.5;
      float hh = h21(cell);
      float dl = step(0.8, hh) * smoothstep(0.3, 0.04, length(f));
      float band = smoothstep(-0.55, -0.04, el);
      vec3 lc = mix(vec3(1.0, 0.7, 0.36), vec3(0.72, 0.85, 1.0), step(0.88, h21(cell + 7.1)));
      vec3 cityN = vec3(0.02, 0.015, 0.014) + vec3(0.1, 0.055, 0.025) * band * band + lc * dl * (0.18 + 0.7 * band) * (0.85 + 0.15 * sin(uT * 1.7 + hh * 40.0));
      vec3 cityD = mix(vec3(0.62, 0.62, 0.6), vec3(0.3, 0.29, 0.27), smoothstep(-0.04, -0.5, el)) * (0.85 + 0.3 * h21(floor(g * 0.4)));
      col = mix(cityD, cityN, uNight);
    }
  }
  float fres = 0.78 + 0.4 * pow(1.0 - abs(dot(V, N)), 3.0);
  gl_FragColor = vec4(col * vec3(0.93, 0.91, 0.88) * vS * fres + vec3(0.006), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

// ───────────────────────── the room ─────────────────────────
const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
const lin = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
const W3 = (p, h, q) => [wx(p, q), Y0 + h, wz(p, q)];
const N3 = (dp, dh, dq) => [F.fx * dp + F.rx * dq, dh, F.fz * dp + F.rz * dq];
const angOf = (p, q) => { const x = wx(p, q) - F.cx, z = wz(p, q) - F.cz; let a = Math.atan2(x, z) / (Math.PI * 2); return a - Math.floor(a); };

function buildMirror(MI, LED, low) {
  // ceiling: diamond coffers between the core and the glass top; even grid vertices hang low (the ridges carry LED seams)
  const Dc = D + LEAN - 0.06;
  const nO = low ? 3 : 5, nI = low ? 2 : 4;
  const gl = [...lin(-Dc, -C, nO), ...lin(-C, C, nI).slice(1), ...lin(C, Dc, nO).slice(1)];
  const n = gl.length;
  const onRim = (i, j) => i === 0 || j === 0 || i === n - 1 || j === n - 1 || (Math.max(Math.abs(gl[i]), Math.abs(gl[j])) < C + 1e-4);
  const hv = (i, j) => (onRim(i, j) ? 0.035 : ((i + j) & 1) ? 0.04 + 0.04 * hash(i, j) : 0.16 + 0.07 * hash(i, j));
  const V = (i, j) => W3(gl[i], H - hv(i, j), gl[j]);
  const down = [0, -1, 0];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
    const pc = (gl[i] + gl[i + 1]) / 2, qc = (gl[j] + gl[j + 1]) / 2;
    if (Math.abs(pc) < C && Math.abs(qc) < C) continue;
    const a = V(i, j), b = V(i + 1, j), c = V(i + 1, j + 1), d = V(i, j + 1);
    const s1 = [0.8 + 0.35 * hash(i * 3 + 1, j)], s2 = [0.8 + 0.35 * hash(i, j * 3 + 2)];
    let e0, e1;
    if (((i + j) & 1) === 0) { MI.tri(a, b, c, down, s1); MI.tri(a, c, d, down, s2); e0 = [i, j]; e1 = [i + 1, j + 1]; }
    else { MI.tri(a, b, d, down, s1); MI.tri(b, c, d, down, s2); e0 = [i + 1, j]; e1 = [i, j + 1]; }
    // LED seam just under the ridge
    const A = V(e0[0], e0[1]), B = V(e1[0], e1[1]);
    const dx = B[0] - A[0], dz = B[2] - A[2], L = Math.hypot(dx, dz) || 1, w = 0.008, ox = -dz / L * w, oz = dx / L * w, lo = 0.012;
    const pm = (gl[e0[0]] + gl[e1[0]]) / 2, qm = (gl[e0[1]] + gl[e1[1]]) / 2;
    const ex = [angOf(pm, qm), Math.hypot(pm, qm), 0.55];
    LED.quad([A[0] + ox, A[1] - lo, A[2] + oz], [B[0] + ox, B[1] - lo, B[2] + oz], [B[0] - ox, B[1] - lo, B[2] - oz], [A[0] - ox, A[1] - lo, A[2] - oz], down, ex);
  }
  // cove line around the ceiling edge, just inside the glass head
  for (let f = 0; f < 4; f++) {
    const [sp, sq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    const e = Dc - 0.05, w = 0.02;
    const P0 = sp ? [sp * e, -e] : [-e, sq * e], P1 = sp ? [sp * e, e] : [e, sq * e];
    const ip = sp ? -sp * w : 0, iq = sq ? -sq * w : 0;
    for (let k = 0; k < 8; k++) {
      const a0 = k / 8, a1 = (k + 1) / 8;
      const pa = P0[0] + (P1[0] - P0[0]) * a0, qa = P0[1] + (P1[1] - P0[1]) * a0, pb = P0[0] + (P1[0] - P0[0]) * a1, qb = P0[1] + (P1[1] - P0[1]) * a1;
      LED.quad(W3(pa, H - 0.045, qa), W3(pb, H - 0.045, qb), W3(pb + ip, H - 0.045, qb + iq), W3(pa + ip, H - 0.045, qa + iq), down,
        [angOf((pa + pb) / 2, (qa + qb) / 2), Math.hypot((pa + pb) / 2, (qa + qb) / 2), 0.55]);
    }
  }
  // core cladding: faceted mirror panels on the four core faces (the lift face keeps its door and label free)
  const h0 = 0.13;
  for (let f = 0; f < 4; f++) {
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    const tp = -nq, tq = np; // along the face
    const lift = f === 0;
    const sL = lift ? [...lin(-C, -0.72, 2), ...lin(0.72, C, 2)] : lin(-C, C, low ? 4 : 6);
    const hL = lift ? [...lin(h0, 2.86, low ? 3 : 5), H] : lin(h0, H, low ? 3 : 5);
    const out = N3(np, 0, nq);
    const pt = (s, h, off) => W3(np * (C + off) + tp * s, h, nq * (C + off) + tq * s);
    for (let i = 0; i < sL.length - 1; i++) for (let j = 0; j < hL.length - 1; j++) {
      const s0 = sL[i], s1 = sL[i + 1], hA = hL[j], hB = hL[j + 1];
      if (s1 - s0 < 0.01) continue;
      if (lift && Math.abs((s0 + s1) / 2) < 0.72 && (hA + hB) / 2 < 2.86) continue;
      const off = (ii, jj, s, h) => (Math.abs(Math.abs(s) - C) < 1e-3 || h < h0 + 1e-3 || h > H - 1e-3 ? 0.02 : ((ii + jj) & 1) ? 0.025 + 0.015 * hash(ii + f * 31, jj) : 0.075 + 0.02 * hash(jj + f * 17, ii));
      const a = pt(s0, hA, off(i, j, s0, hA)), b = pt(s1, hA, off(i + 1, j, s1, hA)), c = pt(s1, hB, off(i + 1, j + 1, s1, hB)), d = pt(s0, hB, off(i, j + 1, s0, hB));
      const s1v = [0.78 + 0.35 * hash(i + 5 * f, j * 7)], s2v = [0.78 + 0.35 * hash(i * 7, j + 3 * f)];
      if (((i + j) & 1) === 0) { MI.tri(a, b, c, out, s1v); MI.tri(a, c, d, out, s2v); } else { MI.tri(a, b, d, out, s1v); MI.tri(b, c, d, out, s2v); }
    }
    // toe light along the top of the skirting
    const segs = lift ? [[-C, -0.66], [0.66, C]] : [[-C, C]];
    for (const [sa, sb] of segs) {
      LED.quad(pt(sa, 0.118, 0.066), pt(sb, 0.118, 0.066), pt(sb, 0.132, 0.066), pt(sa, 0.132, 0.066), out,
        [angOf(np * C, nq * C), C * 1.2, 0.5]);
    }
  }
}

function buildFloor(SB, BL, LED, low) {
  const flat = (p0, p1, q0, q1, h, col, mat = SB, cell = null, k = 1) => {
    const pc = (p0 + p1) / 2, qc = (q0 + q1) / 2;
    // plane faces +Z: tip it flat (pitch -90° faces it up), yaw so its local Y runs along +p
    mat.add(unitPlane(), M(wx(pc, qc), Y0 + h, wz(pc, qc), yawOf(1, 0) + Math.PI, -Math.PI / 2, Math.abs(q1 - q0), Math.abs(p1 - p0), 1), col, cell, k);
  };
  // dark polished band along the glass + brass edge
  const bw = 0.7;
  flat(D - bw, D, -D, D, 0.006, 0x1b1d22); flat(-D, -D + bw, -D, D, 0.006, 0x1b1d22);
  flat(-D + bw, D - bw, D - bw, D, 0.006, 0x1b1d22); flat(-D + bw, D - bw, -D, -D + bw, 0.006, 0x1b1d22);
  const bz = 0x9a7a3a, e = 0.018;
  flat(D - bw - e, D - bw, -D + bw, D - bw, 0.007, bz); flat(-D + bw, -D + bw + e, -D + bw, D - bw, 0.007, bz);
  flat(-D + bw, D - bw, D - bw - e, D - bw, 0.007, bz); flat(-D + bw, D - bw, -D + bw, -D + bw + e, 0.007, bz);
  // the compass ring: dark stone annulus, brass edges, ticks
  const ring = (r0, r1, h, col, seg = 96) => {
    const g = new THREE.RingGeometry(r0, r1, seg, 1).toNonIndexed();
    SB.add(g, M(F.cx, Y0 + h, F.cz, 0, -Math.PI / 2), col); g.dispose();
  };
  ring(2.45, 3.0, 0.006, 0x16181c); ring(2.43, 2.47, 0.0075, 0xb08a3e); ring(2.98, 3.03, 0.0075, 0xb08a3e);
  ring(2.62, 2.66, 0.0075, 0x6a5428); ring(2.78, 2.82, 0.0075, 0x6a5428);
  if (!low) for (let k = 0; k < 72; k++) {
    const a = k / 72 * Math.PI * 2, big = k % 6 === 0, r0 = 3.03, r1 = big ? 3.2 : 3.1;
    const x = F.cx + Math.sin(a) * (r0 + r1) / 2, z = F.cz + Math.cos(a) * (r0 + r1) / 2;
    SB.add(unitPlane(), M(x, Y0 + 0.0075, z, a + Math.PI, -Math.PI / 2, big ? 0.022 : 0.012, r1 - r0, 1), 0xb08a3e);
  }
  // LED ring (chaser)
  const R0 = 2.68, R1 = 2.76, NS = 128, hh = Y0 + 0.009;
  for (let k = 0; k < NS; k++) {
    const a0 = k / NS * Math.PI * 2, a1 = (k + 1) / NS * Math.PI * 2;
    const P = (r, a) => [F.cx + Math.sin(a) * r, hh, F.cz + Math.cos(a) * r];
    const am = ((k + 0.5) / NS);
    LED.quad(P(R0, a0), P(R1, a0), P(R1, a1), P(R0, a1), [0, 1, 0], [am, 2.72, 1.1]);
  }
  // LED sill strip at the foot of the glass
  const sE = D - 0.07, sw = 0.024;
  for (let f = 0; f < 4; f++) {
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    const tp = -nq, tq = np;
    for (let k = 0; k < 12; k++) {
      const s0 = -sE + 2 * sE * k / 12, s1 = -sE + 2 * sE * (k + 1) / 12;
      const P = (s, o) => W3(np * (sE - o) + tp * s, 0.008, nq * (sE - o) + tq * s);
      const sm = (s0 + s1) / 2;
      LED.quad(P(s0, 0), P(s1, 0), P(s1, sw), P(s0, sw), [0, 1, 0], [angOf(np * sE + tp * sm, nq * sE + tq * sm), D, 0.7]);
    }
  }
  // compass disks on the four axes, upright for someone looking out
  for (let f = 0; f < 4; f++) {
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    const d = N3(np, 0, nq), card = Math.abs(d[2]) > Math.abs(d[0]) ? (d[2] < 0 ? 0 : 2) : (d[0] > 0 ? 1 : 3);
    const r = 3.36, p = np * r, q = nq * r;
    BL.add(unitDisk(28), M(wx(p, q), Y0 + 0.008, wz(p, q), yawOf(np, nq) + Math.PI, -Math.PI / 2, 0.2, 0.2, 1), 0xffffff, CELL['COMP' + card], 0.4);
  }
  // photo spot (south side, back to the glass)
  if (!low) {
    const p = -(D - 1.05), q = 1.0;
    BL.add(unitPlane(), M(wx(p, q), Y0 + 0.008, wz(p, q), yawOf(-1, 0) + Math.PI, -Math.PI / 2, 0.8, 0.4, 1), 0xffffff, CELL.PHOTO, 0.38);
  }
}

function buildCore(SB, BL, low) {
  // skirting + corner trims
  for (let f = 0; f < 4; f++) {
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    const tp = -nq, tq = np;
    const segs = f === 0 ? [[-C, -0.64], [0.64, C]] : [[-C, C]];
    for (const [sa, sb] of segs) {
      const sm = (sa + sb) / 2, len = sb - sa, o = C + 0.03;
      SB.add(unitBox(), ML(np * o + tp * sm, 0.06, nq * o + tq * sm, np, nq, 0, len, 0.12, 0.072), 0x101113);
    }
  }
  for (const [sp, sq] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) SB.add(unitBox(), ML(sp * (C + 0.02), H / 2, sq * (C + 0.02), 1, 0, 0, 0.1, H, 0.1), 0x2a2d32);
  // panel on a core face: frame + backlit atlas cell
  const panel = (np, nq, s, h, w, ht, cell, k = 1) => {
    const tp = -nq, tq = np, o = C + 0.1;
    SB.add(unitBox(), ML(np * (C + 0.07) + tp * s, h, nq * (C + 0.07) + tq * s, np, nq, 0, w + 0.08, ht + 0.08, 0.06), 0x15171a);
    BL.add(unitPlane(), ML(np * (o + 0.004) + tp * s, h, nq * (o + 0.004) + tq * s, np, nq, 0, w, ht, 1), 0xffffff, cell, k);
  };
  panel(0, 1, 0, 1.6, 1.6, 1.2, CELL.INFO, 1);          // right-hand core face: heights
  panel(-1, 0, 0, 1.62, 1.6, 1.2, CELL.MAP, 1);         // back face (opposite the lift): area map
  panel(0, -1, 0, 1.5, 0.64, 0.48, CELL.STAMP, 0.85);   // left face: stamp sign over the table
  // TOP DECK sign above the lift label
  BL.add(unitPlane(), ML(C + 0.1, 3.0, 0, 1, 0, 0, 0.9, 0.225, 1), 0xffffff, CELL.SIGN, 1);
  SB.add(unitBox(), ML(C + 0.07, 3.0, 0, 1, 0, 0, 0.96, 0.27, 0.05), 0x15171a);
  // ledge under the map
  SB.add(unitBox(), ML(-(C + 0.12), 0.94, 0, -1, 0, 0, 1.5, 0.03, 0.14), 0xb08a3e);
  // stamp table (left face)
  const tq0 = -(C + 0.25);
  SB.add(unitBox(), ML(0, 0.44, tq0, 0, -1, 0, 0.66, 0.86, 0.38), 0x2b2420);
  SB.add(unitBox(), ML(0, 0.89, tq0 - 0.01, 0, -1, 0, 0.74, 0.04, 0.44), 0x6b4a2e);
  if (!low) {
    SB.add(unitBox(), ML(-0.2, 0.9175, tq0 - 0.05, 0, -1, 0, 0.13, 0.015, 0.09), 0x161616);
    SB.add(unitBox(), ML(-0.2, 0.926, tq0 - 0.05, 0, -1, 0, 0.11, 0.003, 0.07), 0x8a1a18);
    for (const [dp, col] of [[-0.02, 0xc42a26], [0.06, 0x2a5aa8]]) {
      SB.add(unitCyl(10), ML(dp, 0.92, tq0 - 0.02, 0, -1, 0, 0.026, 0.02, 0.026), col);
      SB.add(unitCyl(10), ML(dp, 0.965, tq0 - 0.02, 0, -1, 0, 0.018, 0.07, 0.018), 0x8a6a44);
      SB.add(unitCyl(10), ML(dp, 1.005, tq0 - 0.02, 0, -1, 0, 0.024, 0.016, 0.024), 0x8a6a44);
    }
    SB.add(unitBox(), ML(0.22, 0.916, tq0 - 0.04, 0, -1, 0, 0.16, 0.012, 0.22), 0xf2ead8);
    SB.add(unitBox(), ML(0.22, 0.923, tq0 - 0.04, 0, -1, 0.0, 0.15, 0.002, 0.2), 0xfaf4e6);
  }
  solid(-0.42, 0.42, -(C + 0.5), -C, 'stamp');
}

function buildTelescope(SB, BL, p, q, dp, dq) {
  const yaw = yawOf(dp, dq), x = wx(p, q), z = wz(p, q);
  const base = M(x, Y0, z, yaw);
  const put = (geo, local, col, cell = null, k = 1) => SB.add(geo, _m.multiplyMatrices(base, local), col, cell, k);
  const L = (lx, ly, lz, sx, sy, sz, pitch = 0, yw = 0) => M(lx, ly, lz, yw, pitch, sx, sy, sz, new THREE.Matrix4());
  const OR = 0xd2501c, WH = 0xeeeeea, DK = 0x24272b, ST = 0x8b9096;
  put(unitCyl(20), L(0, 0.02, 0, 0.2, 0.04, 0.2), DK);
  put(unitCyl(16), L(0, 0.065, 0, 0.11, 0.05, 0.11), 0x3a3e44);
  put(unitCyl(14), L(0, 0.53, 0, 0.055, 0.94, 0.055), OR);
  put(unitCyl(14), L(0, 0.6, 0, 0.058, 0.07, 0.058), WH);
  put(unitCyl(14), L(0, 1.0, 0, 0.07, 0.05, 0.07), ST);
  // coin box on the user's side with its label
  put(unitBox(), L(0, 0.84, -0.1, 0.17, 0.2, 0.1), WH);
  BL.add(unitPlane(), _m.multiplyMatrices(base, L(0, 0.85, -0.1505, 0.15, 0.075, 1, 0, Math.PI)), 0xffffff, CELL.SCOPE, 0.8);
  put(unitBox(), L(0, 0.76, -0.152, 0.05, 0.012, 0.004), 0x0b0c0e);
  // yoke
  put(unitBox(), L(0, 1.04, 0, 0.42, 0.03, 0.05), ST);
  for (const s of [-1, 1]) put(unitBox(), L(s * 0.195, 1.14, 0, 0.03, 0.2, 0.05), ST);
  // head, tipped a little down, pivot at 1.25
  const head = new THREE.Matrix4().multiplyMatrices(base, M(0, 1.25, 0, 0, 0.08));
  const hp = (geo, local, col) => SB.add(geo, _m.multiplyMatrices(head, local), col);
  hp(unitBox(), L(0, 0, 0.02, 0.34, 0.2, 0.36), OR);
  hp(unitBox(), L(0, 0.035, 0.02, 0.346, 0.045, 0.366), WH);
  hp(unitBox(), L(0, 0.11, 0.02, 0.3, 0.02, 0.32), WH);
  for (const s of [-1, 1]) {
    hp(unitCyl(14), L(s * 0.085, 0, 0.25, 0.068, 0.1, 0.068, Math.PI / 2), 0x2c3036);
    hp(unitDisk(14), L(s * 0.085, 0, 0.301, 0.058, 0.058, 1), 0x0e2638);
    hp(unitCyl(10), L(s * 0.06, 0.01, -0.19, 0.028, 0.06, 0.028, Math.PI / 2), 0x151515);
    hp(unitCyl(10), L(s * 0.06, 0.01, -0.225, 0.034, 0.022, 0.034, Math.PI / 2), 0x0a0a0a);
  }
  // side knobs
  for (const s of [-1, 1]) hp(unitBox(), L(s * 0.185, 0, 0.02, 0.03, 0.06, 0.06), ST);
  solid(p - 0.26 * Math.abs(dp) - 0.24 * Math.abs(dq), p + 0.26 * Math.abs(dp) + 0.24 * Math.abs(dq), q - 0.26 * Math.abs(dq) - 0.24 * Math.abs(dp), q + 0.26 * Math.abs(dq) + 0.24 * Math.abs(dp));
}

function buildPlaque(SB, BL, p, q) {
  // slim black post near the glass, brass plate tilted toward the room
  SB.add(unitBox(), ML(p, 0.01, q, -1, 0, 0, 0.32, 0.02, 0.26), 0x1a1c1f);
  SB.add(unitBox(), ML(p, 0.42, q, -1, 0, 0, 0.09, 0.8, 0.09), 0x2a2d31);
  const tilt = -1.02; // plate normal ≈ 32° above horizontal → mostly up, facing the room
  SB.add(unitBox(), ML(p, 0.86, q, -1, 0, tilt, 0.56, 0.36, 0.035), 0x2a2d31);
  // face: +Z of the plane toward the room, pushed out along the plate normal
  const m = ML(p, 0.86, q, -1, 0, tilt, 0.5, 0.3125, 1);
  m.multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.019));
  BL.add(unitPlane(), m, 0xffffff, CELL.PLAQUE, 0.55);
  solid(p - 0.2, p + 0.2, q - 0.3, q + 0.3);
}

function buildPlacards(SB, BL, occupied) {
  // a small card hung inside the rail where the line from the tower to each place crosses the glass
  const byFace = new Map();
  PLACES.forEach((pl, k) => {
    if (k > 7) return;
    const dx = pl.x - F.cx, dz = pl.z - F.cz, lp = dx * F.fx + dz * F.fz, lq = dx * F.rx + dz * F.rz;
    let face, s;
    if (Math.abs(lp) >= Math.abs(lq)) { face = lp > 0 ? 0 : 2; s = lq / Math.abs(lp) * D; } else { face = lq > 0 ? 1 : 3; s = lp / Math.abs(lq) * D; }
    // along-face coordinate s: measured on the face's +tangent (tp, tq) = (-nq, np)
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][face];
    const sT = (face === 0 || face === 2) ? s * (np) : s * (-nq); // convert q- or p-coordinate into the tangent coordinate
    if (!byFace.has(face)) byFace.set(face, []);
    byFace.get(face).push({ k, s: Math.max(-D + 0.6, Math.min(D - 0.6, sT)) });
  });
  for (const [face, list] of byFace) {
    const [np, nq] = [[1, 0], [0, 1], [-1, 0], [0, -1]][face];
    const tp = -nq, tq = np;
    const occ = occupied[face] || [];
    list.sort((a, b) => a.s - b.s);
    for (const it of list) for (const [o, r] of occ) if (Math.abs(it.s - o) < r) it.s = o + (it.s >= o ? r : -r);
    for (let i = 1; i < list.length; i++) if (list[i].s - list[i - 1].s < 0.5) list[i].s = list[i - 1].s + 0.5;
    for (const it of list) it.s = Math.max(-D + 0.6, Math.min(D - 0.6, it.s));
    for (const it of list) {
      const o = D - 0.31, p = np * o + tp * it.s, q = nq * o + tq * it.s;
      SB.add(unitBox(), ML(p, 0.86, q, -np, -nq, -0.75, 0.46, 0.13, 0.012), 0x8b9096);
      const m = ML(p, 0.86, q, -np, -nq, -0.75, 0.44, 0.11, 1); m.multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.0065));
      BL.add(unitPlane(), m, 0xffffff, CELL['PL' + it.k], 0.6);
    }
  }
}

function findPlaces() {
  PLACES.length = 0;
  const P = layout.POI || {};
  const lobby = layout.ROOMS.find(r => r && r.kind === 'lobby');
  const list = [
    P.scramble && ['灯町スクランブル', 'Akarimachi Scramble', P.scramble.x, P.scramble.z],
    lobby && ['灯タワー', 'Akari Tower', lobby.cx, lobby.cz],
    P.station && ['灯町駅', 'Akarimachi Station', P.station.x, P.station.z],
    P.shrine && ['鈴ノ森神社', 'Suzunomori Shrine', P.shrine.x, P.shrine.z],
    P.hospital && ['汐見病院', 'Shiomi Hospital', P.hospital.x, P.hospital.z],
    ['汐見運河', 'Shiomi Canal', F.cx, (layout.PERIM ? (layout.PERIM.waterZ0 + layout.PERIM.waterZ1) / 2 : 285)],
    P.ramen && ['らーめん 辰', 'Ramen Tatsu', P.ramen.x, P.ramen.z],
  ].filter(Boolean);
  for (const [jp, en, x, z] of list) {
    const d = Math.hypot(x - F.cx, z - F.cz);
    PLACES.push({ jp, en, x, z, dist: d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 10) * 10 + ' m' });
  }
}

function addMesh(geo, mat, name) {
  const m = new THREE.Mesh(geo, mat); m.name = name; m.matrixAutoUpdate = false; m.updateMatrix();
  rooms.prep(m); grp.add(m);
  ST.calls++; ST.tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  return m;
}
function trisGeo(T, extraName, size) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(T.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(T.n, 3));
  g.setAttribute(extraName, new THREE.Float32BufferAttribute(T.x, size));
  g.computeBoundingSphere(); return g;
}

// ───────────────────────── people ─────────────────────────
let low_ = false, people = { a: null, b: null, c: null, solidV: false }, retryT = 0;
function spawnPeople() {
  if (typeof peds.spawnStatic !== 'function') return;
  if (!people.a) {
    const ap = C + 0.45, aq = C - 0.35;
    people.a = peds.spawnStatic(wx(ap, aq), wz(ap, aq), yawOf(0.75, -0.66), { pose: 'stand', y: Y0, look: { outfit: 'suit', seed: 2507 }, glance: true });
    if (people.a) solid(ap - 0.24, ap + 0.24, aq - 0.24, aq + 0.24);
  }
  if (low_) return;
  const vq = D - 0.55;
  if (!people.b) people.b = peds.spawnStatic(wx(0.38, vq), wz(0.38, vq), yawOf(0.15, 1), { pose: 'phone', y: Y0, look: { outfit: 'casual', seed: 2511 } });
  if (!people.c) people.c = peds.spawnStatic(wx(-0.3, vq), wz(-0.3, vq), yawOf(0.35, 0.94), { pose: 'stand', y: Y0, look: { outfit: 'casualW', seed: 2519 } });
  if ((people.b || people.c) && !people.solidV) { people.solidV = true; solid(-0.62, 0.66, vq - 0.25, D); }
}
const peopleDone = () => people.a && (low_ || (people.b && people.c));

export function init() {
  room = layout.ROOMS.find(r => r && r.kind === 'towertop') || null;
  if (!room || ready) return;
  const low = !!(G.quality && G.quality.level === 'low');
  makeFrame();
  grp = rooms.group(room);
  U.uC.value.set(F.cx, F.cz); U.uFloor.value = Y0 + 0.005; U.uSill.value = D - 0.06; U.uD.value = D;
  findPlaces();
  const atlas = paintAtlas();
  const SB = new Batch(), BL = new Batch(), MI = new Tris(1), LED = new Tris(3);
  buildMirror(MI, LED, low);
  buildFloor(SB, BL, LED, low);
  buildCore(SB, BL, low);
  // north (lift side): plaque left of centre, telescope right; south: second telescope; visitors on the right-hand side
  const bay = D / 6;  // glass bays are D/3 wide; their centres sit at ±D/6, ±D/2, …
  const tp = D - 0.65;
  buildPlaque(SB, BL, D - 0.72, -bay);
  buildTelescope(SB, BL, tp, bay, 1, 0);
  buildTelescope(SB, BL, -tp, -bay, -1, 0);
  if (!low) buildPlacards(SB, BL, { 0: [[-bay, 0.45], [bay, 0.45]], 2: [[bay, 0.45]], 1: [[0, 0.95]] });
  const statMat = rooms.litTexMat(atlas, { kind: room.kind, vertexColors: true, roughness: 0.55 });
  const backMat = rooms.litTexMat(atlas, { glow: 0.9, vertexColors: true, roughness: 0.5 });
  addMesh(trisGeo(MI, 'aS', 1), mirrorMaterial(), 'towertop-mirror');
  addMesh(trisGeo(LED, 'aL', 3), ledMaterial(), 'towertop-led');
  addMesh(SB.build(), statMat, 'towertop-static');
  addMesh(BL.build(), backMat, 'towertop-backlit');
  // spots: the player stands 0.62 m inside each telescope, facing out
  const spot = (id, p, q, dp, dq) => layout.addSpot({ id, kind: 'scope', room: room.id, x: wx(p, q), z: wz(p, q), y: Y0, yaw: yawOf(dp, dq), r: 0.9,
    label: 'Telescope ¥100', jp: '望遠鏡', data: { deck: 'top' } });
  spot('towertop-scope-1', tp - 0.62, bay, 1, 0);
  spot('towertop-scope-2', -(tp - 0.62), -bay, -1, 0);
  ST.spots = 2;
  // people: the attendant by the lift, two visitors at the right-hand glass (retried from update while the pool is full)
  low_ = low;
  spawnPeople();
  ready = true;
  update(0);
}

export function update(dt) {
  if (!ready || !grp || !grp.visible) return;
  t += dt || 0;
  U.uT.value = t;
  if (!peopleDone() && (retryT += dt || 0) > 3) { retryT = 0; spawnPeople(); }
  U.uNight.value = G.env ? Math.max(0, Math.min(1, G.env.night)) : 1;
}
