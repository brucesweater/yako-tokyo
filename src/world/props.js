// props.js — street furniture on the sidewalks of every block.
// Street lamps (emissive heads + additive ground pools + faint haze cones), live traffic signals (instanced lenses),
// pedestrian signals, utility poles with the classic Tokyo wire tangle, guard pipes, bollards, vending machines,
// street trees, planters, bus stops, road signs, convex mirrors, post boxes, bicycles, cones, A-frame boards, phone booths.
// Everything is merged per 172 m chunk or instanced: ~25 draw calls in total. No real lights: glow = emissive + bloom,
// and props near lamps get a baked "lamp light" term (vertex attribute aLit) that is switched on by G.env.night.
// PROGRESS NOTES (round 3, env3): done — keepBlocked() rebuilds KEEP_CLEAR when rooms are registered later; tower block
// (layout.TOWER_SITE): pavements uncluttered at the plaza edge, 24 m entrance span on the north pavement kept clear with a
// rail gap, zebra mouths across Suzu Lane kept clear (TOWER_KEEP). Not started: nothing else planned.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — small low parts in their own 3 × 3 cells ('props-solid-small'): no mirror, dither fade 115–150 m (horizontal), cells beyond that hidden.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { rng, rand, randInt, pick, clamp, canvasTex, mergeGeos, tint, JP_FONT } from '../core/util.js';
import {
  XROADS, ZROADS, NODES, BLOCKS, EDGES, PARKING, POI, SW, CURB, CW_W, STOP_BACK,
  signalState, crosswalks, addBox, addCircle, surfaceAt, ROOMS,
} from './layout.js';
import * as layout from './layout.js';

/** Debug/info for tests: counts and the last observed signal state per node. */
/** Vending machines: front-face centre of every machine, filled in init(). [{x, z}] */
export const VENDING = [];
export const info = { lamps: 0, signalHeads: 0, pedHeads: 0, poles: 0, vending: 0, trees: 0, drawCalls: 0, states: [] };
/** v2 street furniture positions (for tests, minimap, missions): [{kind:'works'|'trash'|'cabinet'|'busstop', x, z}] */
export const FURNITURE = [];

// ───────────────────────── geometry helpers ─────────────────────────
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

/** Transform geometry: pitch (about local X) then yaw (about Y), then translate. */
function xf(g, x, y, z, yaw = 0, pitch = 0, roll = 0) {
  _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));
  return g.applyMatrix4(_m4.compose(_v.set(x, y, z), _q, _one));
}
function tubeG(r, ax, ay, az, bx, by, bz, seg = 6, open = true, r2 = r) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz) || 1e-4;
  const g = new THREE.CylinderGeometry(r2, r, L, seg, 1, open);
  _v2.set(dx / L, dy / L, dz / L); _q.setFromUnitVectors(_up, _v2);
  return g.applyMatrix4(_m4.compose(_v.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _one));
}
function colorize(g, c, k = 1) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function quadUV(w, h, rect, W, H) {
  const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
  const u0 = rect[0] / W, u1 = (rect[0] + rect[2]) / W, vt = 1 - rect[1] / H, vb = 1 - (rect[1] + rect[3]) / H;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), vb + uv.getY(i) * (vt - vb));
  return g;
}

// batches
// round 3.1 (pfs): low small parts (top under SMALL_TOP, footprint under SMALL_W: bollards, bikes, bags, cones, benches …
// two thirds of all prop triangles) go to their own 3 × 3 grid of 172 m cells, kept out of the mirror (env.js already skips small meshes there) and faded
// out with a dither between SMALL_FADE0 and SMALL_FADE1 m (horizontal distance), so dropping a cell never pops.
const NCH = 3, CHS = 172, CH0 = -258;
const chunkOf = (x, z) => clamp(Math.floor((x - CH0) / CHS), 0, NCH - 1) + NCH * clamp(Math.floor((z - CH0) / CHS), 0, NCH - 1);
const NSM = 3, CSM = 172;
const smallOf = (x, z) => clamp(Math.floor((x - CH0) / CSM), 0, NSM - 1) + NSM * clamp(Math.floor((z - CH0) / CSM), 0, NSM - 1);
const SMALL_TOP = 2.7, SMALL_W = 2.2, SMALL_FADE0 = 115, SMALL_FADE1 = 150;
const B = { solid: [], leaf: [], small: [], glow: [], atlas: [], sign: [], pool: [], cone: [] };
for (let i = 0; i < NCH * NCH; i++) { B.solid.push([]); B.leaf.push([]); }
for (let i = 0; i < NSM * NSM; i++) B.small.push([]);
const wirePos = [];
const LAMPS = []; // light sources for the baked lamp term: {x,y,z,c:Color,R,I}

function S(g, col) {
  tint(g, col);
  const p = g.attributes.position;
  let y1 = -1e9, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0, n = p.count; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (y1 < SMALL_TOP && x1 - x0 < SMALL_W && z1 - z0 < SMALL_W) B.small[smallOf((x0 + x1) / 2, (z0 + z1) / 2)].push(g);
  else B.solid[chunkOf(p.getX(0), p.getZ(0))].push(g);
  return g;
}
const box = (w, h, d, x, y, z, yaw, col, pitch = 0) => S(xf(new THREE.BoxGeometry(w, h, d), x, y, z, yaw, pitch), col);
const vcyl = (r0, r1, y0, y1, x, z, col, seg = 6) => S(xf(new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 1, Math.max(r0, r1) < 0.09), x, (y0 + y1) / 2, z), col);
const tube = (r, ax, ay, az, bx, by, bz, col, seg = 5, open = true) => S(tubeG(r, ax, ay, az, bx, by, bz, seg, open), col);
const GL = (g, col, k = 1) => { colorize(g, _c.set(col), k); B.glow.push(g); return g; };

function pool(x, y, z, w, d, yaw, col, k) {
  const g = new THREE.PlaneGeometry(w, d); xf(g, x, y, z, yaw, -Math.PI / 2);
  colorize(g, _c.set(col), k); B.pool.push(g);
}
function cone(x, yTop, z, rBot, col, k) {
  const h = yTop - CURB, g = new THREE.CylinderGeometry(0.22, rBot, h, 10, 1, true);
  const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3); _c.set(col);
  for (let i = 0; i < n; i++) { const t = (p.getY(i) + h / 2) / h, f = k * t * t; a[i * 3] = _c.r * f; a[i * 3 + 1] = _c.g * f; a[i * 3 + 2] = _c.b * f; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.translate(x, CURB + h / 2, z); B.cone.push(g);
}
function addLamp(x, y, z, col, R, I) { LAMPS.push({ x, y, z, c: new THREE.Color(col), R, I }); }

/** Catenary wire from A to B (sag in metres), appended as line segments. */
function wire(ax, ay, az, bx, by, bz, sag, n = 9) {
  let px = ax, py = ay, pz = az;
  for (let k = 1; k <= n; k++) {
    const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
    wirePos.push(px, py, pz, x, y, z); px = x; py = y; pz = z;
  }
}

// ───────────────────────── palette ─────────────────────────
const C = {
  lampPole: 0xc8ccd1, lampPoleSt: 0x9ba1a8, lampHead: 0x6d737a, sigPole: 0xa7acb2, sigHead: 0x8f969d, sigDark: 0x2a2d31,
  concrete: 0x8f8c86, conDark: 0x5d5b57, rail: 0xe9ebee, bollard: 0xd8dadd, steel: 0x8d939a, black: 0x1b1c1f,
  mirror: 0xff7a1a, glassDark: 0x1d2a33, post: 0xc41d27, trunk: 0x4a4038, grate: 0x26272a, soil: 0x2e2620,
};
const LIGHT = { avenue: 0xe9f1ff, street: 0xffe1b5, street2: 0xf2f5ff, lane: 0xffbf73 };

// ───────────────────────── textures ─────────────────────────
const SA_W = 2048, SA_H = 1536, VA_W = 2048, VA_H = 1024;
const SA = {
  name: k => [(k % 4) * 512, Math.floor(k / 4) * 128, 512, 128],
  cell: (row, k) => [k * 256, 512 + row * 256, 256, 256],
  aframe: k => [k * 256, 1024, 256, 384],
  strip: k => [k * 256, 1408, 256, 128], // v2: lamp-post banners (drawn sideways), stickers
};
const BANNER_N = 6, ST_CAB = SA.strip(6), ST_TRASH = SA.strip(7), SG_WORKS = SA.cell(1, 6), SG_ARROW = SA.cell(1, 7);
const SIGN = { STOP: SA.cell(0, 0), SP20: SA.cell(0, 1), SP30: SA.cell(0, 2), SP40: SA.cell(0, 3), SP50: SA.cell(0, 4), ONEWAY: SA.cell(0, 5), CROSS: SA.cell(0, 6), BUS: SA.cell(0, 7),
  HYD: SA.cell(1, 0), NOPARK: SA.cell(1, 1), POST: SA.cell(1, 2), TIME: SA.cell(1, 3), BIN: SA.cell(1, 4), PUSH: SA.cell(1, 5) };
const VA = { vend: k => [k * 256, 0, 256, 512], ad: k => [k * 344, 512, 344, 512], BOOTH: [1376, 512, 256, 512], PSIGN: [1632, 512, 256, 256], SHELTER: [1632, 768, 416, 128] };

function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function fitText(c, txt, x, y, maxW, size, weight = 'bold', font = JP_FONT) {
  let s = size; c.font = `${weight} ${s}px ${font}`;
  while (c.measureText(txt).width > maxW && s > 8) { s -= 2; c.font = `${weight} ${s}px ${font}`; }
  c.fillText(txt, x, y);
}

function drawSignAtlas(c) {
  c.clearRect(0, 0, SA_W, SA_H);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  // road name plates (blue, white border)
  const roads = [...XROADS, ...ZROADS];
  roads.forEach((r, k) => {
    const [x, y, w, h] = SA.name(k);
    c.fillStyle = '#1b4a9a'; roundRect(c, x + 4, y + 4, w - 8, h - 8, 10); c.fill();
    c.strokeStyle = '#f2f4f8'; c.lineWidth = 5; roundRect(c, x + 12, y + 12, w - 24, h - 24, 7); c.stroke();
    c.fillStyle = '#ffffff'; fitText(c, r.jp, x + w / 2, y + 52, w - 60, 52);
    fitText(c, r.name.toUpperCase(), x + w / 2, y + 96, w - 80, 24, '600', 'Helvetica, Arial, sans-serif');
  });
  // STOP 止まれ (inverted red triangle)
  { const [x, y] = SIGN.STOP; c.fillStyle = '#ffffff'; c.beginPath(); c.moveTo(x + 8, y + 22); c.lineTo(x + 248, y + 22); c.lineTo(x + 128, y + 236); c.closePath(); c.fill();
    c.fillStyle = '#d0141e'; c.beginPath(); c.moveTo(x + 24, y + 31); c.lineTo(x + 232, y + 31); c.lineTo(x + 128, y + 216); c.closePath(); c.fill();
    c.fillStyle = '#fff'; c.font = `bold 50px ${JP_FONT}`; c.fillText('止まれ', x + 128, y + 82); }
  // speed limits: red ring, blue numerals
  [['SP20', '20'], ['SP30', '30'], ['SP40', '40'], ['SP50', '50']].forEach(([key, t]) => {
    const [x, y] = SIGN[key]; c.fillStyle = '#fff'; c.beginPath(); c.arc(x + 128, y + 128, 122, 0, 7); c.fill();
    c.strokeStyle = '#d3121c'; c.lineWidth = 30; c.beginPath(); c.arc(x + 128, y + 128, 100, 0, 7); c.stroke();
    c.fillStyle = '#1b3f95'; c.font = 'bold 118px Helvetica, Arial, sans-serif'; c.fillText(t, x + 128, y + 134);
  });
  { const [x, y] = SIGN.ONEWAY; c.fillStyle = '#1d4fa3'; roundRect(c, x + 8, y + 60, 240, 136, 10); c.fill();
    c.strokeStyle = '#fff'; c.lineWidth = 4; roundRect(c, x + 16, y + 68, 224, 120, 6); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(x + 30, y + 112); c.lineTo(x + 170, y + 112); c.lineTo(x + 170, y + 90); c.lineTo(x + 230, y + 128); c.lineTo(x + 170, y + 166); c.lineTo(x + 170, y + 144); c.lineTo(x + 30, y + 144); c.closePath(); c.fill();
    c.fillStyle = '#1d4fa3'; c.font = `bold 26px ${JP_FONT}`; c.fillText('一方通行', x + 110, y + 129); }
  { const [x, y] = SIGN.CROSS; c.fillStyle = '#1d4fa3'; roundRect(c, x + 14, y + 14, 228, 228, 12); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(x + 128, y + 34); c.lineTo(x + 226, y + 214); c.lineTo(x + 30, y + 214); c.closePath(); c.fill();
    c.fillStyle = '#111'; c.beginPath(); c.arc(x + 136, y + 104, 13, 0, 7); c.fill();
    c.lineCap = 'round'; c.strokeStyle = '#111'; c.lineWidth = 13; c.beginPath(); c.moveTo(x + 132, y + 122); c.lineTo(x + 124, y + 160); c.lineTo(x + 104, y + 196); c.moveTo(x + 124, y + 160); c.lineTo(x + 146, y + 196); c.moveTo(x + 112, y + 140); c.lineTo(x + 150, y + 146); c.stroke();
    c.fillStyle = '#111'; for (let k = 0; k < 4; k++) c.fillRect(x + 64 + k * 34, y + 202, 20, 8); }
  { const [x, y] = SIGN.BUS; c.fillStyle = '#fff'; c.beginPath(); c.arc(x + 128, y + 128, 124, 0, 7); c.fill();
    c.strokeStyle = '#11845a'; c.lineWidth = 16; c.beginPath(); c.arc(x + 128, y + 128, 110, 0, 7); c.stroke();
    c.fillStyle = '#11845a'; c.font = `bold 58px ${JP_FONT}`; c.fillText('バス停', x + 128, y + 104);
    c.fillStyle = '#222'; c.font = `bold 26px ${JP_FONT}`; c.fillText('灯都交通', x + 128, y + 160); c.font = 'bold 20px Helvetica, Arial'; c.fillText('BUS STOP', x + 128, y + 190); }
  { const [x, y] = SIGN.HYD; c.fillStyle = '#d4141c'; c.beginPath(); c.arc(x + 128, y + 128, 122, 0, 7); c.fill();
    c.strokeStyle = '#fff'; c.lineWidth = 8; c.beginPath(); c.arc(x + 128, y + 128, 108, 0, 7); c.stroke();
    c.fillStyle = '#fff'; c.font = `bold 66px ${JP_FONT}`; c.fillText('消火栓', x + 128, y + 118); c.fillStyle = '#ffd400'; c.font = 'bold 26px Helvetica'; c.fillText('HYDRANT', x + 128, y + 176); }
  { const [x, y] = SIGN.NOPARK; c.fillStyle = '#1d4fa3'; c.beginPath(); c.arc(x + 128, y + 128, 104, 0, 7); c.fill();
    c.strokeStyle = '#d3121c'; c.lineWidth = 24; c.beginPath(); c.arc(x + 128, y + 128, 108, 0, 7); c.stroke();
    c.beginPath(); c.moveTo(x + 56, y + 56); c.lineTo(x + 200, y + 200); c.stroke(); }
  { const [x, y] = SIGN.POST; c.fillStyle = '#f4f4f4'; roundRect(c, x + 28, y + 40, 200, 176, 14); c.fill();
    c.fillStyle = '#c41d27'; c.font = 'bold 96px Helvetica'; c.fillText('〒', x + 128, y + 112); c.fillStyle = '#222'; c.font = `bold 30px ${JP_FONT}`; c.fillText('ゆうびん', x + 128, y + 182); }
  { const [x, y] = SIGN.TIME; c.fillStyle = '#f7f7f2'; c.fillRect(x + 20, y + 4, 216, 248); c.fillStyle = '#11845a'; c.fillRect(x + 20, y + 4, 216, 40);
    c.fillStyle = '#fff'; c.font = `bold 22px ${JP_FONT}`; c.fillText('灯町駅 ゆき 時刻表', x + 128, y + 25); c.fillStyle = '#333'; c.font = '15px Helvetica';
    for (let h = 0; h < 10; h++) { c.fillText(String(14 + h), x + 40, y + 60 + h * 19); c.fillText(['05 21 38 52', '08 24 40 56', '12 33 51', '04 19 35 50', '10 30 50'][h % 5], x + 140, y + 60 + h * 19); } }
  { const [x, y] = SIGN.BIN; c.fillStyle = '#fff'; roundRect(c, x + 20, y + 60, 216, 136, 12); c.fill(); c.fillStyle = '#1d5fb0'; c.font = `bold 46px ${JP_FONT}`; c.fillText('かん・びん', x + 128, y + 110); c.font = 'bold 22px Helvetica'; c.fillText('CANS · BOTTLES', x + 128, y + 160); }
  { const [x, y] = SIGN.PUSH; c.fillStyle = '#f0c419'; roundRect(c, x + 40, y + 20, 176, 216, 16); c.fill(); c.fillStyle = '#222'; c.font = `bold 30px ${JP_FONT}`; c.fillText('押しボタン', x + 128, y + 62); c.fillStyle = '#e0e0e0'; c.beginPath(); c.arc(x + 128, y + 150, 46, 0, 7); c.fill(); c.fillStyle = '#c33'; c.beginPath(); c.arc(x + 128, y + 150, 30, 0, 7); c.fill(); }
  // A-frame boards
  const AF = [
    ['#1c1b1a', '#f3e2b5', '居酒屋', 'とり蔵', '生ビール 390円', 'やきとり 一本 120円'],
    ['#7a1214', '#fff1d6', 'らーめん', '麺処 しぶき', '替玉 無料', '深夜2時まで'],
    ['#24342b', '#e8f1df', 'CAFE', '喫茶 ほたる', '珈琲 & トースト', 'OPEN 7:00'],
    ['#151a3d', '#9fe8ff', 'カラオケ', 'ネオン洞', '30分 ¥200', '朝まで歌える'],
    ['#101010', '#e7c46b', 'BAR', 'NOCTURNE', 'ハイボール ¥500', '2F →'],
    ['#f2efe6', '#33302a', '本日の', 'おすすめ', '鯖の味噌煮定食', '¥880'],
    ['#ffd21f', '#1a1a1a', '工事中', 'ご迷惑を', 'おかけします', '灯町建設'],
    ['#2b1408', '#ffcf8a', '焼肉', '炭火 炎', '上ロース ¥1280', '飲み放題 あり'],
  ];
  AF.forEach((d, k) => {
    const [x, y, w, h] = SA.aframe(k);
    c.fillStyle = d[0]; roundRect(c, x + 8, y + 6, w - 16, h - 12, 10); c.fill();
    c.strokeStyle = d[1]; c.lineWidth = 3; roundRect(c, x + 18, y + 16, w - 36, h - 32, 6); c.stroke();
    c.fillStyle = d[1]; fitText(c, d[2], x + w / 2, y + 66, w - 50, 46); fitText(c, d[3], x + w / 2, y + 130, w - 50, 40);
    c.fillRect(x + 50, y + 168, w - 100, 3); fitText(c, d[4], x + w / 2, y + 220, w - 46, 26, '600'); fitText(c, d[5], x + w / 2, y + 274, w - 46, 22, '500');
    if (k === 6) { c.fillStyle = '#1a1a1a'; for (let s = 0; s < 6; s++) { c.beginPath(); c.moveTo(x + 18 + s * 40, y + h - 40); c.lineTo(x + 38 + s * 40, y + h - 40); c.lineTo(x + 18 + s * 40 + 20, y + h - 18); c.lineTo(x + s * 40, y + h - 18); c.fill(); } }
  });
  drawStripAtlas(c);
}
/** v2 strip (y 1408..1536): six vertical lamp-post banners drawn sideways (banner top = canvas right), two stickers. */
function drawStripAtlas(c) {
  const BN = [
    ['#b0123a', '#ffe9ef', '灯町商店街', 'AKARI'], ['#0f5c8a', '#e8f6ff', '夜市 毎週金曜', 'NIGHT'], ['#1d6b3a', '#f0ffe8', 'ようこそ 汐見へ', 'SHIOMI'],
    ['#e2a40b', '#1a1408', '紅小路 夏まつり', 'MATSURI'], ['#3a2a7a', '#efe8ff', '灯町 光の祭典', 'LIGHTS'], ['#d24a12', '#fff4e6', '安全運転 宣言の街', 'SAFE'],
  ];
  BN.forEach((d, k) => {
    const [x, y, w, h] = SA.strip(k);
    c.fillStyle = d[0]; c.fillRect(x, y, w, h);
    c.fillStyle = d[1]; c.fillRect(x + 4, y + 6, w - 8, 5); c.fillRect(x + 4, y + h - 11, w - 8, 5);
    // banner frame: up = canvas +x, right = canvas +y. Characters stacked from the top (canvas right end) downwards.
    const chars = [...d[2]].filter(ch => ch !== ' '), step = Math.min(30, 200 / chars.length);
    c.save(); c.font = `bold ${Math.round(step * 0.95)}px ${JP_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    chars.forEach((ch, i) => { c.save(); c.translate(x + w - 26 - i * step, y + h * 0.42); c.rotate(Math.PI / 2); c.fillText(ch, 0, 0); c.restore(); });
    c.save(); c.translate(x + 30, y + h * 0.42); c.rotate(Math.PI / 2); c.font = 'bold 15px Helvetica, Arial, sans-serif'; c.fillText(d[3], 0, 0); c.restore();
    c.restore();
    c.fillStyle = d[1]; c.globalAlpha = 0.85; c.beginPath(); c.arc(x + 46, y + h * 0.8, 9, 0, 7); c.fill(); c.globalAlpha = 1;
  });
  { const [x, y, w, h] = ST_CAB; c.fillStyle = '#e9e7df'; c.fillRect(x, y, w, h);
    c.fillStyle = '#f2c200'; c.beginPath(); c.moveTo(x + 40, y + 18); c.lineTo(x + 72, y + 78); c.lineTo(x + 8, y + 78); c.closePath(); c.fill();
    c.fillStyle = '#111'; c.font = 'bold 40px Helvetica'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('!', x + 40, y + 56);
    c.font = `bold 26px ${JP_FONT}`; c.textAlign = 'left'; c.fillText('灯都電力', x + 90, y + 34); c.fillStyle = '#c41d27'; c.fillText('高圧注意', x + 90, y + 70);
    c.fillStyle = '#333'; c.font = '14px Helvetica'; c.fillText('No. 3-118-AK', x + 90, y + 104); }
  { const [x, y, w, h] = ST_TRASH; c.fillStyle = '#f6f6f0'; c.fillRect(x, y, w, h); c.fillStyle = '#1f7a3e'; c.fillRect(x, y, w, 34);
    c.fillStyle = '#fff'; c.font = `bold 24px ${JP_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('ごみ集積所', x + w / 2, y + 18);
    c.fillStyle = '#222'; c.font = `bold 17px ${JP_FONT}`; c.fillText('可燃 月・木　資源 水', x + w / 2, y + 58); c.fillText('朝8時までに出してください', x + w / 2, y + 88);
    c.fillStyle = '#1f7a3e'; c.font = '13px Helvetica'; c.fillText('KOMOREBI-CHO 3', x + w / 2, y + 114); }
  { const [x, y] = SG_WORKS; c.fillStyle = '#ffd21f'; c.fillRect(x + 6, y + 6, 244, 244); c.strokeStyle = '#151515'; c.lineWidth = 6; c.strokeRect(x + 14, y + 14, 228, 228);
    c.fillStyle = '#151515'; c.font = `bold 50px ${JP_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('工事中', x + 128, y + 58);
    // a worker figure with a shovel (simple pictogram)
    c.beginPath(); c.arc(x + 100, y + 104, 14, 0, 7); c.fill(); c.lineCap = 'round'; c.lineWidth = 13; c.strokeStyle = '#151515';
    c.beginPath(); c.moveTo(x + 100, y + 122); c.lineTo(x + 108, y + 168); c.lineTo(x + 92, y + 206); c.moveTo(x + 108, y + 168); c.lineTo(x + 130, y + 204); c.moveTo(x + 102, y + 136); c.lineTo(x + 140, y + 150); c.stroke();
    c.lineWidth = 6; c.beginPath(); c.moveTo(x + 128, y + 128); c.lineTo(x + 170, y + 196); c.stroke(); c.fillRect(x + 160, y + 192, 30, 14);
    c.font = `bold 22px ${JP_FONT}`; c.fillText('歩行者は左側へ', x + 128, y + 228); }
  { const [x, y] = SG_ARROW; c.fillStyle = '#0c0c0e'; c.fillRect(x, y, 256, 256); }
}

const VEND = [ // invented brands
  { body: 0xf0f2f4, head: '#1d63c9', glow: 0xdfeaff, brand: 'AQUA HOUR', jp: 'みずの時間', hc: '#fff' },
  { body: 0x1a1a1c, head: '#121212', glow: 0xffe2b0, brand: 'KUMO COFFEE', jp: 'くも珈琲', hc: '#e2b65a' },
  { body: 0xc8202a, head: '#a3121b', glow: 0xffe6e0, brand: 'AKANE TEA', jp: 'あかね茶房', hc: '#fff' },
  { body: 0x5fb2e6, head: '#2b8bd0', glow: 0xe2f4ff, brand: 'SORAIRO SODA', jp: 'そらいろ', hc: '#fff' },
  { body: 0x2f7d45, head: '#1f5a30', glow: 0xe8ffe8, brand: 'MIDORI', jp: '緑茶處', hc: '#f4f0d0' },
  { body: 0xf4f1f2, head: '#e2457f', glow: 0xffe6f0, brand: 'NEKO POP', jp: 'ねこポップ', hc: '#fff' },
  { body: 0x64c9c9, head: '#2aa3a8', glow: 0xe6ffff, brand: 'YUKIMI ICE', jp: 'ゆきみ氷菓', hc: '#fff' },
  { body: 0x16204a, head: '#0c1230', glow: 0xfff1b0, brand: 'BOLT', jp: '雷エナジー', hc: '#ffd91a' },
];
function drawVendAtlas(c) {
  const r = rng(9091);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#000'; c.fillRect(0, 0, VA_W, VA_H);
  const canCols = ['#e8392f', '#2f6fe8', '#f2c230', '#2fae5a', '#f07c1c', '#9a3de0', '#ffffff', '#1b1b1b', '#c9a36b', '#58c7e8', '#e85ca0', '#7a4a22'];
  VEND.forEach((d, k) => {
    const [x0, y0, w, h] = VA.vend(k);
    const bc = '#' + new THREE.Color(d.body).getHexString();
    c.fillStyle = bc; c.fillRect(x0, y0, w, h);
    // header
    c.fillStyle = d.head; c.fillRect(x0 + 6, y0 + 8, w - 12, 58);
    c.fillStyle = d.hc; fitText(c, d.brand, x0 + w / 2, y0 + 30, w - 30, 28, 'bold', 'Helvetica, Arial, sans-serif');
    fitText(c, d.jp, x0 + w / 2, y0 + 54, w - 40, 17);
    // display window
    const g = c.createLinearGradient(0, y0 + 70, 0, y0 + 300); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dfe7f0');
    c.fillStyle = g; c.fillRect(x0 + 12, y0 + 72, w - 24, 232);
    const rows = 3, per = k === 6 ? 5 : 7, cw = (w - 36) / per;
    for (let row = 0; row < rows; row++) {
      const ry = y0 + 80 + row * 76;
      for (let i = 0; i < per; i++) {
        const cx = x0 + 18 + i * cw, col = pick(r, canCols), bottle = r() < 0.45;
        if (k === 6) { c.fillStyle = pick(r, ['#ffe6f0', '#fff3c4', '#c4f0ff', '#e0ffd0']); roundRect(c, cx + 3, ry + 4, cw - 6, 44, 6); c.fill(); c.fillStyle = col; c.fillRect(cx + 6, ry + 18, cw - 12, 10); }
        else if (bottle) { c.fillStyle = col; roundRect(c, cx + cw * 0.22, ry + 14, cw * 0.56, 38, 5); c.fill(); c.fillRect(cx + cw * 0.38, ry + 4, cw * 0.24, 12); c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(cx + cw * 0.22, ry + 28, cw * 0.56, 9); }
        else { c.fillStyle = col; roundRect(c, cx + cw * 0.16, ry + 10, cw * 0.68, 42, 4); c.fill(); c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillRect(cx + cw * 0.16, ry + 22, cw * 0.68, 6); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(cx + cw * 0.16, ry + 10, cw * 0.1, 42); }
        c.fillStyle = '#222'; c.font = 'bold 10px Helvetica'; c.fillText(pick(r, ['100', '130', '150', '160', '180']), cx + cw / 2, ry + 59);
        const sold = r() < 0.06; c.fillStyle = sold ? '#e8262a' : '#2d8cf0'; c.fillRect(cx + cw * 0.25, ry + 65, cw * 0.5, 6);
      }
    }
    // lower panel
    c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(x0 + 12, y0 + 310, w - 24, 2);
    c.fillStyle = '#20232a'; roundRect(c, x0 + w - 74, y0 + 322, 58, 96, 6); c.fill();
    c.fillStyle = '#4cff9a'; c.font = 'bold 14px monospace'; c.fillText('¥ 0', x0 + w - 45, y0 + 340);
    c.fillStyle = '#888'; c.fillRect(x0 + w - 52, y0 + 360, 14, 30); c.fillStyle = '#111'; c.fillRect(x0 + w - 47, y0 + 364, 4, 22);
    c.fillStyle = '#d33'; c.beginPath(); c.arc(x0 + w - 45, y0 + 404, 6, 0, 7); c.fill();
    c.fillStyle = d.head; roundRect(c, x0 + 18, y0 + 326, w - 106, 82, 8); c.fill();
    c.fillStyle = d.hc; fitText(c, k === 1 ? 'あったか〜い' : (k === 6 ? 'つめた〜い' : 'つめた〜い / あったか〜い'), x0 + 18 + (w - 106) / 2, y0 + 352, w - 120, 16);
    fitText(c, d.brand, x0 + 18 + (w - 106) / 2, y0 + 384, w - 120, 22, 'bold', 'Helvetica, Arial');
    c.fillStyle = '#0d0e10'; roundRect(c, x0 + 28, y0 + 430, w - 56, 58, 6); c.fill();
    c.fillStyle = '#9aa'; c.font = `bold 12px ${JP_FONT}`; c.fillText('とりだしぐち', x0 + w / 2, y0 + 498);
  });
  const ADS = [
    ['#0b1e4a', '#ff4fa3', '夜行バス', 'どこまでも、朝まで。', 'YAKŌ LINER', '#ffe0f0'],
    ['#ffec3d', '#e8262a', 'HANABI', 'はじける ガム', 'NEW 柚子ミント', '#1a1a1a'],
    ['#111111', '#5ff0ff', '眠らない美術館', 'NIGHT MUSEUM', '灯町 現代美術館 〜2/28', '#ffffff'],
    ['#0c6d8a', '#ffffff', '汐見水族館', 'SHIOMI AQUARIUM', 'クラゲの夜 開催中', '#bff6ff'],
  ];
  ADS.forEach((d, k) => {
    const [x, y, w, h] = VA.ad(k);
    const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, d[0]); g.addColorStop(1, '#000'); c.fillStyle = g; c.fillRect(x + 4, y + 4, w - 8, h - 8);
    c.fillStyle = d[1]; c.globalAlpha = 0.85; c.beginPath(); c.arc(x + w * 0.5, y + h * 0.42, w * 0.32, 0, 7); c.fill(); c.globalAlpha = 1;
    c.fillStyle = d[5]; fitText(c, d[2], x + w / 2, y + 70, w - 40, 48); fitText(c, d[3], x + w / 2, y + 118, w - 40, 26, '600');
    c.fillStyle = '#fff'; fitText(c, d[4], x + w / 2, y + h - 60, w - 30, 24, '600');
    c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x + 4, y + 4, w - 8, 18);
  });
  { const [x, y, w, h] = VA.BOOTH; const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#d9f5e2'); g.addColorStop(1, '#7fa894'); c.fillStyle = g; c.fillRect(x, y, w, h);
    c.fillStyle = '#3cb26a'; c.fillRect(x, y, w, 52); c.fillStyle = '#fff'; c.font = `bold 26px ${JP_FONT}`; c.fillText('公衆電話', x + w / 2, y + 20); c.font = 'bold 14px Helvetica'; c.fillText('PUBLIC TELEPHONE', x + w / 2, y + 42);
    c.fillStyle = '#4b6a5a'; c.fillRect(x + 70, y + 170, 116, 150); c.fillStyle = '#9fb8a9'; c.fillRect(x + 82, y + 190, 92, 40); c.fillStyle = '#2b3d33'; for (let i = 0; i < 12; i++) c.fillRect(x + 90 + (i % 3) * 28, y + 240 + Math.floor(i / 3) * 18, 18, 10);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(x + 20, y + 60, 10, h - 80); c.strokeStyle = '#2d3d35'; c.lineWidth = 8; c.strokeRect(x + 4, y + 56, w - 8, h - 60); }
  { const [x, y, w, h] = VA.PSIGN; c.fillStyle = '#ffd400'; roundRect(c, x + 6, y + 6, w - 12, h - 12, 18); c.fill(); c.fillStyle = '#1b3f95'; c.beginPath(); c.arc(x + w / 2, y + 108, 80, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.font = 'bold 120px Helvetica'; c.fillText('P', x + w / 2, y + 112); c.fillStyle = '#1a1a1a'; c.font = `bold 30px ${JP_FONT}`; c.fillText('24h 空', x + w / 2, y + 220); }
  { const [x, y, w, h] = VA.SHELTER; c.fillStyle = '#0f6e4b'; c.fillRect(x, y, w, h); c.fillStyle = '#fff'; c.font = `bold 46px ${JP_FONT}`; c.fillText('バスのりば', x + w * 0.38, y + h / 2); c.font = 'bold 24px Helvetica'; c.fillText('BUS', x + w * 0.85, y + h / 2); }
}
function drawPedFigure(c, walking) {
  c.fillStyle = '#121314'; c.fillRect(0, 0, 128, 128);
  c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.lineCap = 'round'; c.lineJoin = 'round';
  if (!walking) {
    c.beginPath(); c.arc(64, 24, 12, 0, 7); c.fill();
    roundRect(c, 50, 40, 28, 44, 6); c.fill();
    c.lineWidth = 9; c.beginPath(); c.moveTo(46, 46); c.lineTo(42, 80); c.moveTo(82, 46); c.lineTo(86, 80); c.stroke();
    c.lineWidth = 12; c.beginPath(); c.moveTo(57, 82); c.lineTo(56, 118); c.moveTo(71, 82); c.lineTo(72, 118); c.stroke();
  } else {
    c.beginPath(); c.arc(70, 22, 12, 0, 7); c.fill();
    c.lineWidth = 16; c.beginPath(); c.moveTo(68, 42); c.lineTo(62, 78); c.stroke();
    c.lineWidth = 9; c.beginPath(); c.moveTo(66, 46); c.lineTo(84, 64); c.lineTo(92, 78); c.moveTo(64, 48); c.lineTo(48, 62); c.lineTo(40, 76); c.stroke();
    c.lineWidth = 12; c.beginPath(); c.moveTo(62, 78); c.lineTo(80, 96); c.lineTo(86, 120); c.moveTo(62, 78); c.lineTo(52, 100); c.lineTo(34, 116); c.stroke();
  }
}

// ───────────────────────── sides of blocks ─────────────────────────
const SIDES = [];
function mkSide(b, dir, road, ox, oz, tx, tz, nx, nz, L) {
  const s = { b, dir, road, ox, oz, tx, tz, nx, nz, L, occ: [], drives: [], pos: nx + nz > 0, ring: road.i === 0 || road.i === 6 };
  s.yawRoad = Math.atan2(-nx, -nz);
  SIDES.push(s); return s;
}
const P = (sd, s, o) => [sd.ox + sd.tx * s + sd.nx * o, sd.oz + sd.tz * s + sd.nz * o];
function occupy(sd, s0, s1, zones) { for (const z of zones) sd.occ.push({ s0, s1, z }); }
function free(sd, s0, s1, z) {
  if (s0 < 0 || s1 > sd.L) return false;
  for (const o of sd.occ) if (o.z === z && o.s1 > s0 && o.s0 < s1) return false;
  return true;
}
const POIS = Object.values(POI);
function poiClear(x, z, r = 0.5) {
  for (const p of POIS) if (Math.hypot(p.x - x, p.z - z) < 2 + r) return false;
  return !keepBlocked(x, z, r);
}

// ───────────────────────── keep-clear zones (room doors, the start walk) ─────────────────────────
/** Zones nothing of ours may stand in: a disc round each street-level room door plus the strip from the door to the
 *  kerb, and the 7 m walk from the start point to the starter car. [{ax,az,bx,bz,r,disc,room}] */
export const KEEP_CLEAR = [];
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 > 1e-9 ? clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
/** True when a prop of radius rad at (x,z) would block a room doorway or the start walk. */
export function keepBlocked(x, z, rad = 0) {
  if ((ROOMS ? ROOMS.length : 0) !== keepRoomsN) buildKeepClear(); // rooms registered after our first pass (round 3)
  for (const K of KEEP_CLEAR) {
    if (K.disc && Math.hypot(x - K.ax, z - K.az) < K.disc + rad) return true;
    if (segDist(x, z, K.ax, K.az, K.bx, K.bz) < K.r + rad) return true;
  }
  return false;
}
let keepRoomsN = -1;
/** Round 3: the Tokyo Tower block. The entrance strip on the north pavement (toward Chuo Avenue) and the zebra across
 *  Suzu Lane to the park's west gate (z = lot centre). Values come from layout.TOWER_SITE (tower.js may refine the door). */
export const TOWER_KEEP = { ok: false, ex0: 0, ex1: 0, zebraZ: 0, zebraHalf: 2.2 };
function towerKeep() {
  const S = layout.TOWER_SITE;
  if (!S || !Number.isFinite(S.cx)) return;
  TOWER_KEEP.ok = true;
  TOWER_KEEP.ex0 = S.cx - 12; TOWER_KEEP.ex1 = S.cx + 12; TOWER_KEEP.zebraZ = S.cz;
  // entrance: the whole pavement width in front of the lot's north edge, 24 m wide
  KEEP_CLEAR.push({ ax: TOWER_KEEP.ex0 + 1, az: S.z0 - SW / 2, bx: TOWER_KEEP.ex1 - 1, bz: S.z0 - SW / 2, r: SW / 2 + 0.3, disc: 0, room: null, tag: 'tower', nx: 0, nz: -1, w: 24 });
  // zebra across Suzu Lane: T lot east edge → park lot west edge
  const bx = S.x1 + SW, px = BLOCKS.find(b => b.kind === 'P' && Math.abs(b.x0 - (S.x1 + SW)) < 20)?.x0;
  if (Number.isFinite(px)) KEEP_CLEAR.push({ ax: S.x1, az: S.cz, bx: px + SW, bz: S.cz, r: TOWER_KEEP.zebraHalf, disc: 0, room: null, tag: 'zebra', nx: 1, nz: 0, w: 4 });
  else KEEP_CLEAR.push({ ax: S.x1, az: S.cz, bx: bx, bz: S.cz, r: TOWER_KEEP.zebraHalf, disc: 0, room: null, tag: 'zebra', nx: 1, nz: 0, w: 4 });
}
function buildKeepClear() {
  KEEP_CLEAR.length = 0;
  keepRoomsN = ROOMS ? ROOMS.length : 0;
  for (const rm of (ROOMS || [])) {
    const d = rm && rm.door; if (!d || rm.upper || !Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
    const nl = Math.hypot(d.nx || 0, d.nz || 0) || 1, nx = (d.nx || 0) / nl, nz = (d.nz || 0) / nl;
    let len = SW + 0.6;
    for (let t = 0.3; t < 16; t += 0.2) { if (surfaceAt(d.x + nx * t, d.z + nz * t) === 'road') { len = t + 0.2; break; } }
    KEEP_CLEAR.push({ ax: d.x, az: d.z, bx: d.x + nx * len, bz: d.z + nz * len, r: Math.max(0.95, (d.w || 1.6) / 2 + 0.45), disc: 2.6, room: rm.id, nx, nz, w: d.w || 1.6 });
  }
  const st = POI.start, car = POI.starterCar;
  if (st && car) KEEP_CLEAR.push({ ax: st.x, az: st.z, bx: car.x, bz: car.z, r: 1.3, disc: 1.2, room: null });
  towerKeep();
}
/** Round 3: the tower block's pavements stay uncluttered (no vending / bikes / boards at the plaza edge), the entrance
 *  span and both zebra mouths stay fully clear, with gaps in the guard rails. */
function reserveTowerOnSides() {
  if (!TOWER_KEEP.ok) return;
  for (const sd of SIDES) {
    if (sd.b.kind === 'T') {
      occupy(sd, 0, sd.L, 'l');
      if (sd.dir === 'n') { const a = TOWER_KEEP.ex0 - sd.ox, b = TOWER_KEEP.ex1 - sd.ox; occupy(sd, a, b, 'klrm'); sd.drives.push([a + 0.5, b - 0.5]); }
    }
    const zebraSide = (sd.b.kind === 'T' && sd.dir === 'e') || (sd.b.kind === 'P' && sd.dir === 'w' && sd.b.j === BLOCKS[layout.TOWER_SITE.block]?.j);
    if (zebraSide && TOWER_KEEP.zebraZ > sd.oz && TOWER_KEEP.zebraZ < sd.oz + sd.L) {
      const c = TOWER_KEEP.zebraZ - sd.oz, h = TOWER_KEEP.zebraHalf + 1.2;
      occupy(sd, c - h, c + h, 'klrm'); sd.drives.push([c - TOWER_KEEP.zebraHalf - 0.3, c + TOWER_KEEP.zebraHalf + 0.3]);
    }
  }
}
/** Reserve every side span that a keep-clear zone crosses, so placement along the side skips it (all zones + a rail gap). */
function reserveKeepOnSides() {
  for (const K of KEEP_CLEAR) {
    if (!K.room) continue;
    for (const sd of SIDES) {
      if (K.nx * sd.nx + K.nz * sd.nz > -0.7) continue; // door must face this side's road
      const s = (K.ax - sd.ox) * sd.tx + (K.az - sd.oz) * sd.tz, o = (K.ax - sd.ox) * sd.nx + (K.az - sd.oz) * sd.nz;
      if (o < -0.5 || o > 30 || s < -3 || s > sd.L + 3) continue;
      const half = Math.max(K.disc, K.w / 2 + 0.6);
      occupy(sd, s - half, s + half, 'klrm');
      sd.drives.push([s - K.w / 2 - 0.5, s + K.w / 2 + 0.5]);
    }
  }
}
function sideCollider(sd, s0, s1, o0, o1, h, tag) {
  const [ax, az] = P(sd, s0, o0), [bx, bz] = P(sd, s1, o1);
  addBox(ax, az, bx, bz, h, tag);
}
function rectSpan(sd, r) {
  const b = sd.b;
  if (sd.dir === 'n' && Math.abs(r.z0 - (b.z0 + SW)) < 0.7) return [r.x0 - b.x0, r.x1 - b.x0];
  if (sd.dir === 's' && Math.abs(r.z1 - (b.z1 - SW)) < 0.7) return [r.x0 - b.x0, r.x1 - b.x0];
  if (sd.dir === 'w' && Math.abs(r.x0 - (b.x0 + SW)) < 0.7) return [r.z0 - b.z0, r.z1 - b.z0];
  if (sd.dir === 'e' && Math.abs(r.x1 - (b.x1 - SW)) < 0.7) return [r.z0 - b.z0, r.z1 - b.z0];
  return null;
}

// ───────────────────────── street lamps ─────────────────────────
function lampAvenue(sd, s) {
  const [x, z] = P(sd, s, 0.55), nx = sd.nx, nz = sd.nz, ry = nx !== 0 ? 0 : Math.PI / 2;
  vcyl(0.2, 0.18, CURB, CURB + 0.55, x, z, C.conDark, 8);
  vcyl(0.13, 0.085, CURB, 10.1, x, z, C.lampPole, 6);
  // road arm (gentle bend) + head
  tube(0.07, x, 9.2, z, x - nx * 0.9, 9.95, z - nz * 0.9, C.lampPole, 6);
  tube(0.06, x - nx * 0.9, 9.95, z - nz * 0.9, x - nx * 2.5, 10.1, z - nz * 2.5, C.lampPole, 6);
  const hx = x - nx * 2.85, hz = z - nz * 2.85;
  box(0.98, 0.13, 0.4, hx, 10.1, hz, ry, C.lampHead);
  GL(xf(new THREE.BoxGeometry(0.82, 0.03, 0.3), hx, 10.02, hz, ry), LIGHT.avenue);
  addLamp(hx, 9.9, hz, LIGHT.avenue, 11, 1.0);
  pool(hx, 0.02, hz, 18, 18, 0, LIGHT.avenue, 0.3);
  cone(hx, 9.95, hz, 4.2, LIGHT.avenue, 1);
  // sidewalk arm
  tube(0.045, x, 6.05, z, x + nx * 1.15, 6.25, z + nz * 1.15, C.lampPole, 6);
  const px = x + nx * 1.35, pz = z + nz * 1.35;
  box(0.5, 0.11, 0.28, px, 6.25, pz, ry, C.lampHead);
  GL(xf(new THREE.BoxGeometry(0.4, 0.03, 0.2), px, 6.185, pz, ry), LIGHT.avenue);
  addLamp(px, 6.0, pz, LIGHT.avenue, 6, 0.65);
  const [sx, sz] = P(sd, s, SW * 0.55);
  pool(sx, CURB + 0.02, sz, sd.tx ? 10 : SW + 0.3, sd.tx ? SW + 0.3 : 10, 0, LIGHT.avenue, 0.4);
  addCircle(x, z, 0.17, 10, 'pole');
  info.lamps++;
}
function lampStreet(sd, s, col) {
  const [x, z] = P(sd, s, 0.55), nx = sd.nx, nz = sd.nz, ry = nx !== 0 ? 0 : Math.PI / 2;
  vcyl(0.15, 0.14, CURB, CURB + 0.4, x, z, C.conDark, 6);
  vcyl(0.1, 0.07, CURB, 7.7, x, z, C.lampPoleSt, 6);
  tube(0.05, x, 7.1, z, x - nx * 0.7, 7.55, z - nz * 0.7, C.lampPoleSt, 6);
  tube(0.045, x - nx * 0.7, 7.55, z - nz * 0.7, x - nx * 1.8, 7.62, z - nz * 1.8, C.lampPoleSt, 6);
  const hx = x - nx * 2.05, hz = z - nz * 2.05;
  box(0.72, 0.12, 0.32, hx, 7.62, hz, ry, C.lampHead);
  GL(xf(new THREE.BoxGeometry(0.6, 0.03, 0.24), hx, 7.55, hz, ry), col);
  addLamp(hx, 7.4, hz, col, 8.5, 0.9);
  pool(hx, 0.02, hz, 14, 14, 0, col, 0.34);
  const [sx, sz] = P(sd, s, SW * 0.5);
  pool(sx, CURB + 0.02, sz, sd.tx ? 8 : SW + 0.3, sd.tx ? SW + 0.3 : 8, 0, col, 0.3);
  cone(hx, 7.5, hz, 3.2, col, 0.9);
  addCircle(x, z, 0.13, 7.7, 'pole');
  info.lamps++;
}

// ───────────────────────── utility poles ─────────────────────────
const POLES = new Map(); // roadKey → [{u, x, z, nx, nz, hv:[[x,y,z]...], lo:[..], tel:[..]}]
function utilityPole(sd, s, withLamp, transformer, r) {
  const [x, z] = P(sd, s, 0.6), nx = sd.nx, nz = sd.nz, tx = sd.tx, tz = sd.tz;
  const H = 11.6, ry = nx !== 0 ? 0 : Math.PI / 2; // crossarm runs across the road (along n)
  vcyl(0.19, 0.13, CURB, H, x, z, C.concrete, 6);
  // yellow/black protective sleeve
  for (let k = 0; k < 6; k++) vcyl(0.205, 0.2, CURB + 0.2 + k * 0.3, CURB + 0.5 + k * 0.3, x, z, k % 2 ? 0x1a1a1a : 0xe8c21c, 8);
  // number plate
  box(0.22, 0.42, 0.02, x - nx * 0.2, 2.9, z - nz * 0.2, sd.yawRoad, 0xe9ecef);
  // step bolts
  for (let k = 0; k < 9; k++) { const a = k % 2 ? 1 : -1, y = 2.6 + k * 0.7; box(0.36, 0.03, 0.03, x + tx * a * 0.12, y, z + tz * a * 0.12, ry + Math.PI / 2, C.steel); }
  // crossarms + insulators
  const hv = [], lo = [], tel = [];
  box(1.9, 0.09, 0.09, x - nx * 0.15, 10.85, z - nz * 0.15, ry, C.steel);
  box(1.2, 0.08, 0.08, x - nx * 0.1, 10.05, z - nz * 0.1, ry, C.steel);
  tube(0.025, x, 10.3, z, x - nx * 0.9, 10.82, z - nz * 0.9, C.steel, 4);
  for (const o of [-0.85, 0, 0.7]) { const ix = x - nx * (0.15 + o), iz = z - nz * (0.15 + o); vcyl(0.05, 0.035, 10.9, 11.08, ix, iz, 0xd9d6cf, 6); hv.push([ix, 11.08, iz]); }
  for (const o of [-0.45, 0.45]) { const ix = x - nx * (0.1 + o), iz = z - nz * (0.1 + o); vcyl(0.045, 0.03, 10.09, 10.24, ix, iz, 0xd9d6cf, 6); lo.push([ix, 10.24, iz]); }
  // telecom clamps
  box(0.18, 0.24, 0.18, x + nx * 0.2, 6.6, z + nz * 0.2, 0, C.black);
  tel.push([x + nx * 0.28, 6.55, z + nz * 0.28], [x + nx * 0.25, 6.1, z + nz * 0.25]);
  if (transformer) {
    const cx = x + nx * 0.5, cz = z + nz * 0.5;
    box(0.12, 0.9, 0.12, x + nx * 0.22, 8.4, z + nz * 0.22, 0, C.steel);
    const twin = r() < 0.5;
    for (let k = 0; k < (twin ? 2 : 1); k++) {
      const ox = twin ? (k ? 0.32 : -0.32) : 0;
      vcyl(0.27, 0.27, 7.95, 8.95, cx + tx * ox, cz + tz * ox, 0x9aa1a6, 9);
      vcyl(0.22, 0.12, 8.95, 9.06, cx + tx * ox, cz + tz * ox, 0x7d848a, 9);
      for (const f of [-0.12, 0.12]) vcyl(0.03, 0.025, 9.06, 9.25, cx + tx * (ox + f), cz + tz * (ox + f), 0x5a4d40, 5);
      wire(cx + tx * ox, 9.2, cz + tz * ox, hv[1][0], hv[1][1] - 0.2, hv[1][2], 0.15, 3);
    }
  }
  if (withLamp) {
    const col = LIGHT.lane;
    tube(0.035, x, 5.25, z, x - nx * 1.05, 5.45, z - nz * 1.05, C.steel, 5);
    const hx = x - nx * 1.25, hz = z - nz * 1.25;
    box(0.5, 0.1, 0.22, hx, 5.45, hz, ry, C.lampHead);
    GL(xf(new THREE.BoxGeometry(0.4, 0.03, 0.16), hx, 5.39, hz, ry), col);
    addLamp(hx, 5.25, hz, col, 6.5, 0.85);
    pool(hx, 0.02, hz, 11, 11, 0, col, 0.5);
    const [sx, sz] = P(sd, s, SW * 0.5);
    pool(sx, CURB + 0.02, sz, sd.tx ? 6 : SW + 0.3, sd.tx ? SW + 0.3 : 6, 0, col, 0.28);
    cone(hx, 5.35, hz, 2.4, col, 0.8);
    info.lamps++;
  }
  addCircle(x, z, 0.21, H, 'pole');
  const key = (sd.tx ? 'z' : 'x') + sd.road.i;
  if (!POLES.has(key)) POLES.set(key, []);
  POLES.get(key).push({ u: sd.tx ? x : z, x, z, nx, nz, hv, lo, tel, sd, s });
  info.poles++;
}
function buildWires() {
  const r = rng(4242);
  for (const list of POLES.values()) {
    list.sort((a, b) => a.u - b.u);
    for (let k = 0; k < list.length; k++) {
      const p = list[k], q = list[k + 1];
      if (q && q.u - p.u < 52) {
        const span = Math.hypot(q.x - p.x, q.z - p.z), flip = p.nx !== q.nx || p.nz !== q.nz;
        for (let i = 0; i < 3; i++) { const a = p.hv[i], b = q.hv[flip ? 2 - i : i]; wire(a[0], a[1], a[2], b[0], b[1], b[2], 0.18 + span * 0.008); }
        for (let i = 0; i < 2; i++) { const a = p.lo[i], b = q.lo[flip ? 1 - i : i]; wire(a[0], a[1], a[2], b[0], b[1], b[2], 0.25 + span * 0.01); }
        for (let i = 0; i < 2; i++) { const a = p.tel[i], b = q.tel[i]; wire(a[0], a[1], a[2], b[0], b[1], b[2], 0.4 + span * 0.016, 11); }
        if (r() < 0.6) { const a = p.tel[0], b = q.tel[1]; wire(a[0], a[1] - 0.3, a[2], b[0], b[1] - 0.2, b[2], 0.6 + span * 0.02, 11); }
      }
      // service drops towards the buildings behind the pole
      const sd = p.sd, nd = 1 + Math.floor(r() * 2.5);
      for (let d = 0; d < nd; d++) {
        const ds = p.s + (r() < 0.5 ? -1 : 1) * rand(r, 1.5, 7);
        if (ds < 1 || ds > sd.L - 1) continue;
        const [bx, bz] = P(sd, ds, SW + 0.05), a = p.tel[d % 2];
        wire(a[0], a[1], a[2], bx, rand(r, 3.8, 6.4), bz, rand(r, 0.15, 0.45), 7);
      }
      // across the road to the far side
      if (r() < (p.sd.road.cls === 'lane' ? 0.7 : 0.4)) {
        const far = p.sd.road.w + 0.6 + SW + 0.05, ds = rand(r, -5, 5), a = p.lo[0];
        const bx = p.x - p.nx * far + sd.tx * ds, bz = p.z - p.nz * far + sd.tz * ds;
        wire(a[0], a[1] - 3.5, a[2], bx, rand(r, 5, 7), bz, 0.5 + far * 0.02, 10);
      }
    }
  }
}

// ───────────────────────── trees, planters ─────────────────────────
function hash3(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
// Foliage = clusters of small alpha-tested leaf cards (texture: many small leaves), normals pointing out of the crown
// so the baked lamp term lights the undersides softly. Colour varies per card.
const _ln = new THREE.Vector3(), _lt = new THREE.Vector3(), _lb = new THREE.Vector3();
function leafCluster(cx, cy, cz, rad, sy, cols, r, density = 1) {
  const n = Math.max(4, Math.round((5 + 11 * rad * rad) * density));
  const P = [], N = [], UV = [], CO = [], I = []; const tmp = new THREE.Color();
  for (let k = 0; k < n; k++) {
    // point inside the ellipsoid, biased to the shell
    let ux, uy, uz, l2; do { ux = r() * 2 - 1; uy = r() * 2 - 1; uz = r() * 2 - 1; l2 = ux * ux + uy * uy + uz * uz; } while (l2 > 1 || l2 < 0.05);
    const sh = 0.55 + 0.45 * Math.sqrt(l2), L = Math.sqrt(l2);
    const px = cx + ux / L * sh * rad, py = cy + uy / L * sh * rad * sy, pz = cz + uz / L * sh * rad;
    // outward normal (crown shading) and a random card plane
    _ln.set(ux, uy * 0.8 + 0.2, uz).normalize();
    _lt.set(r() * 2 - 1, (r() * 2 - 1) * 0.6, r() * 2 - 1).normalize();
    _lb.crossVectors(_ln, _lt); if (_lb.lengthSq() < 1e-3) _lb.set(0, 1, 0); _lb.normalize(); _lt.crossVectors(_lb, _ln).normalize();
    const tw = new THREE.Vector3().crossVectors(_lt, _lb).normalize(); // card normal
    const hs = rad * rand(r, 0.42, 0.62), v0 = P.length / 3;
    const q = (k & 3), u0 = (q & 1) * 0.5, w0 = (q >> 1) * 0.5;
    for (const [a, b2, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
      P.push(px + (_lt.x * a + _lb.x * b2) * hs, py + (_lt.y * a + _lb.y * b2) * hs, pz + (_lt.z * a + _lb.z * b2) * hs);
      const nx = _ln.x * 0.75 + tw.x * 0.25, ny = _ln.y * 0.75 + tw.y * 0.25, nz = _ln.z * 0.75 + tw.z * 0.25, nl = Math.hypot(nx, ny, nz) || 1;
      N.push(nx / nl, ny / nl, nz / nl); UV.push(u0 + u * 0.5, w0 + v * 0.5);
    }
    tmp.set(pick(r, cols)).multiplyScalar((0.55 + 0.45 * (uy / L * 0.5 + 0.5)) * (0.75 + r() * 0.45));
    for (let j = 0; j < 4; j++) CO.push(tmp.r, tmp.g, tmp.b);
    I.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(CO, 3)); g.setIndex(I);
  B.leaf[chunkOf(cx, cz)].push(g);
}
// dark, varied greens; ginkgo trees carry a minority of yellow cards as an accent
const GINKGO = [0x4c5a20, 0x3f5222, 0x56662a, 0x47581f, 0xb08a1c, 0x3a4a1c, 0xc49a22];
const ZELKOVA = [0x2c4424, 0x35502a, 0x283c20, 0x3e5a2e, 0x31482a, 0x46602f];
function drawLeafAtlas(c, w, h) {
  c.clearRect(0, 0, w, h);
  const rr = rng(4242), q = w / 2;
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell & 1) * q, oy = (cell >> 1) * q;
    // twig lines
    c.strokeStyle = 'rgba(70,60,50,1)'; c.lineWidth = 2;
    for (let t = 0; t < 3; t++) { c.beginPath(); c.moveTo(ox + q * 0.5, oy + q * 0.95); c.lineTo(ox + q * (0.2 + rr() * 0.6), oy + q * (0.15 + rr() * 0.3)); c.stroke(); }
    for (let k = 0; k < 46; k++) {
      const a = rr() * Math.PI * 2, d = Math.sqrt(rr()) * q * 0.42;
      const x = ox + q / 2 + Math.cos(a) * d, y = oy + q / 2 + Math.sin(a) * d, s = q * (0.045 + rr() * 0.035);
      const l = 150 + Math.floor(rr() * 105);
      c.fillStyle = `rgb(${l},${l},${l})`;
      c.save(); c.translate(x, y); c.rotate(rr() * Math.PI * 2); c.beginPath(); c.ellipse(0, 0, s, s * 0.55, 0, 0, Math.PI * 2); c.fill(); c.restore();
    }
  }
}
/** Low crown parts (below 5 m) that would hang over the roadway are folded back over the sidewalk (buses, trucks). */
function offRoad(x, z, px, py, pz, rad = 0) {
  if (py - rad > 5.0) return [px, pz];
  for (let k = 0; k < 4; k++) {
    const ox = px - x, oz = pz - z, d = Math.hypot(ox, oz) || 1, rx = px + ox / d * rad, rz = pz + oz / d * rad;
    if (surfaceAt(rx, rz) !== 'road') return [px, pz];
    px = x - ox * 0.6; pz = z - oz * 0.6; // mirror toward the building side and pull in
  }
  return [px, pz];
}
function streetTree(x, z, kind, r) {
  box(1.3, 0.03, 1.3, x, CURB + 0.016, z, 0, C.grate);
  box(1.0, 0.025, 1.0, x, CURB + 0.02, z, 0, C.soil);
  const H = kind === 'ginkgo' ? rand(r, 2.6, 3.2) : rand(r, 2.0, 2.5);
  vcyl(0.14, 0.08, CURB, CURB + H + 1.6, x, z, C.trunk, 6);
  const nb = kind === 'ginkgo' ? 5 : 6;
  for (let k = 0; k < nb; k++) {
    const a = k / nb * Math.PI * 2 + r(), y0 = CURB + H + k * 0.22, len = kind === 'ginkgo' ? rand(r, 0.9, 1.3) : rand(r, 1.5, 2.1);
    let ex = x + Math.cos(a) * len, ey = y0 + len * (kind === 'ginkgo' ? 1.3 : 0.9), ez = z + Math.sin(a) * len;
    [ex, ez] = offRoad(x, z, ex, ey, ez, len * 0.7);
    tube(0.045, x, y0, z, ex, ey, ez, C.trunk, 4, true);
    for (let t = 0; t < 2; t++) { // thin twigs
      const b = a + (t ? 0.6 : -0.6) + rand(r, -0.2, 0.2), tl = len * rand(r, 0.45, 0.7);
      const [tx2, tz2] = offRoad(x, z, ex + Math.cos(b) * tl, ey + tl * 0.7, ez + Math.sin(b) * tl);
      tube(0.022, ex, ey, ez, tx2, ey + tl * 0.7, tz2, C.trunk, 3, true);
    }
  }
  if (kind === 'ginkgo') {
    const n = randInt(r, 9, 12);
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1), a = r() * 7, rr = (1 - t) * 1.0 + 0.25;
      const cy = CURB + H + 0.8 + t * 3.8 + rand(r, -0.3, 0.3), cr = 0.95 - t * 0.4 + r() * 0.2;
      const [qx, qz] = offRoad(x, z, x + Math.cos(a) * rr * 0.75, cy - cr * 1.1, z + Math.sin(a) * rr * 0.75, cr);
      leafCluster(qx, cy, qz, cr, 1.1, GINKGO, r);
    }
  } else {
    const n = randInt(r, 9, 12);
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2 + r() * 0.5, rr = rand(r, 0.9, 2.0);
      const cy = CURB + H + rand(r, 2.1, 3.6), cr = rand(r, 0.8, 1.15);
      const [qx, qz] = offRoad(x, z, x + Math.cos(a) * rr, cy - cr * 0.75, z + Math.sin(a) * rr, cr);
      leafCluster(qx, cy, qz, cr, 0.75, ZELKOVA, r);
    }
    leafCluster(x, CURB + H + 3.6, z, 1.5, 0.7, ZELKOVA, r, 0.8);
  }
  addCircle(x, z, 0.2, 5, 'tree');
  info.trees++;
}
function planter(x, z, yaw, len, r) {
  box(len, 0.5, 0.6, x, CURB + 0.25, z, yaw, C.concrete);
  box(len - 0.12, 0.04, 0.48, x, CURB + 0.49, z, yaw, C.soil);
  const n = Math.max(2, Math.round(len / 0.6)), cx = Math.cos(yaw), sz = -Math.sin(yaw);
  for (let k = 0; k < n; k++) { const o = (k - (n - 1) / 2) * (len / n); leafCluster(x + cx * o, CURB + 0.72, z + sz * o, 0.36 + r() * 0.08, 0.75, [0x2c4a22, 0x37552a, 0x24401d], r); }
  addBox(x - Math.abs(cx) * len / 2 - Math.abs(sz) * 0.3, z - Math.abs(sz) * len / 2 - Math.abs(cx) * 0.3, x + Math.abs(cx) * len / 2 + Math.abs(sz) * 0.3, z + Math.abs(sz) * len / 2 + Math.abs(cx) * 0.3, 0.6, 'planter');
}

// ───────────────────────── vending machines, bikes, small things ─────────────────────────
function vendingRow(sd, s, count, withBin, r) {
  const yaw = sd.yawRoad, o = SW - 0.06 - 0.36;
  let d0 = randInt(r, 0, VEND.length - 1);
  for (let k = 0; k < count; k++) {
    const di = (d0 + k * 3) % VEND.length, d = VEND[di], sk = s + k * 1.03 + 0.51;
    const [x, z] = P(sd, sk, o);
    box(0.98, 1.78, 0.72, x, CURB + 0.08 + 0.89, z, yaw, d.body);
    box(1.0, 0.08, 0.7, x, CURB + 0.04, z, yaw, C.black);
    box(1.02, 0.05, 0.78, x, CURB + 1.88, z, yaw, d.body);
    const [fx, fz] = P(sd, sk, o - 0.362);
    const g = quadUV(0.93, 1.72, VA.vend(di), VA_W, VA_H); xf(g, fx, CURB + 0.98, fz, yaw); B.atlas.push(g);
    const [gx, gz] = P(sd, sk, o - 1.25);
    pool(gx, CURB + 0.025, gz, 2.2, 2.4, yaw, d.glow, 0.32);
    addLamp(fx, CURB + 1.1, fz, d.glow, 3.2, 0.7);
    VENDING.push({ x: fx, z: fz });
    info.vending++;
  }
  let w = count * 1.03;
  if (withBin) {
    const sk = s + w + 0.28, [x, z] = P(sd, sk, SW - 0.3);
    box(0.44, 0.82, 0.42, x, CURB + 0.41, z, yaw, 0x2a63b0);
    box(0.46, 0.05, 0.44, x, CURB + 0.84, z, yaw, 0xeceff2);
    const [lx, lz] = P(sd, sk, SW - 0.512); const g = quadUV(0.38, 0.38, SIGN.BIN, SA_W, SA_H); xf(g, lx, CURB + 0.55, lz, yaw); B.sign.push(g);
    w += 0.56;
  }
  sideCollider(sd, s, s + w, SW - 0.82, SW, 1.9, 'vending');
  occupy(sd, s - 0.2, s + w + 0.2, 'l');
}
const BIKE_COLS = [0xb9bec4, 0x1d1e21, 0xf0f0ee, 0xb52a2a, 0x7fc9b4, 0x2d4f8a, 0xd7c08a, 0x55595e];
function bicycle(x, z, yaw, r) {
  const fc = pick(r, BIKE_COLS), parts = [];
  const T = (r0, a, b, c) => { const g = tubeG(r0, a[0], a[1], a[2], b[0], b[1], b[2], 4, true); parts.push([g, c]); };
  for (const wz of [-0.52, 0.52]) parts.push([xf(new THREE.TorusGeometry(0.3, 0.024, 3, 12), 0, 0.33, wz, Math.PI / 2), 0x18191b]);
  const RH = [0, 0.33, -0.52], BB = [0, 0.3, -0.05], ST = [0, 0.92, -0.24], HL = [0, 0.55, 0.37], HT = [0, 0.98, 0.34], FH = [0, 0.33, 0.52];
  T(0.016, BB, ST, fc); T(0.018, BB, HL, fc); T(0.018, HL, HT, fc); T(0.014, HL, FH, fc); T(0.012, BB, RH, fc); T(0.012, [0, 0.82, -0.22], RH, fc);
  T(0.012, [-0.27, 1.03, 0.28], [0.27, 1.03, 0.28], 0x2a2a2a); T(0.014, HT, [0, 1.03, 0.3], 0x777b80);
  parts.push([new THREE.BoxGeometry(0.15, 0.06, 0.26).translate(0, 0.97, -0.27), 0x161616]);
  if (r() < 0.7) parts.push([new THREE.BoxGeometry(0.34, 0.22, 0.28).translate(0, 0.86, 0.62), 0x9aa0a6]);
  parts.push([new THREE.BoxGeometry(0.2, 0.02, 0.32).translate(0, 0.72, -0.5), 0x50555a]);
  for (const [g, c] of parts) { xf(g, x, CURB, z, yaw); S(g, c); }
}
function bikeCluster(sd, s, n, r) {
  for (let k = 0; k < n; k++) {
    const [x, z] = P(sd, s + 0.3 + k * 0.56, SW - 1.0);
    bicycle(x, z, sd.yawRoad + (r() < 0.75 ? 0 : Math.PI) + rand(r, -0.18, 0.18), r);
  }
  if (n >= 4) bikeRack(sd, s + 0.1, s + n * 0.56 + 0.2);
  sideCollider(sd, s, s + n * 0.56 + 0.1, SW - 1.9, SW - 0.1, 1.0, 'bikes');
  occupy(sd, s - 0.2, s + n * 0.56 + 0.3, 'l');
}
function signPost(x, z, yaw, rect, w, h, top, disc = false, poleH = top) {
  vcyl(0.035, 0.03, CURB, poleH, x, z, C.steel, 6);
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  if (disc) S(xf(new THREE.CylinderGeometry(w * 0.47, w * 0.47, 0.02, 18), x + fx * 0.045, top, z + fz * 0.045, yaw, Math.PI / 2), 0x9aa0a6);
  else box(w * 0.98, h * 0.98, 0.02, x + fx * 0.045, top, z + fz * 0.045, yaw, 0x9aa0a6);
  const g = quadUV(w, h, rect, SA_W, SA_H); xf(g, x + fx * 0.058, top, z + fz * 0.058, yaw); B.sign.push(g);
}
function postBox(x, z, yaw) {
  box(0.3, 0.22, 0.28, x, CURB + 0.11, z, yaw, 0x3a3b3e);
  box(0.44, 0.95, 0.38, x, CURB + 0.22 + 0.475, z, yaw, C.post);
  S(xf(new THREE.CylinderGeometry(0.22, 0.22, 0.38, 14, 1, false, Math.PI / 2, Math.PI), x, CURB + 1.17, z, yaw, Math.PI / 2), C.post);
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  box(0.3, 0.03, 0.02, x + fx * 0.2, CURB + 1.0, z + fz * 0.2, yaw, 0x1a1a1a);
  const g = quadUV(0.24, 0.24, SIGN.POST, SA_W, SA_H); xf(g, x + fx * 0.192, CURB + 0.72, z + fz * 0.192, yaw); B.sign.push(g);
  addCircle(x, z, 0.28, 1.4, 'postbox');
}
function trafficCone(x, z, r) {
  box(0.36, 0.04, 0.36, x, CURB + 0.02, z, r() * 3, 0x151515);
  S(xf(new THREE.ConeGeometry(0.15, 0.68, 10), x, CURB + 0.38, z), 0xe8461c);
  S(xf(new THREE.CylinderGeometry(0.06, 0.085, 0.13, 10, 1, true), x, CURB + 0.42, z), 0xf4f4f4);
}
function aFrame(x, z, yaw, k) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (const side of [0, 1]) {
    const yy = yaw + side * Math.PI, sx = Math.sin(yy), sz = Math.cos(yy);
    box(0.6, 0.92, 0.03, x + sx * 0.15, CURB + 0.46, z + sz * 0.15, yy, 0x222222, -0.2);
    const g = quadUV(0.54, 0.82, SA.aframe(side ? (k + 5) % 8 : k), SA_W, SA_H);
    xf(g, x + sx * 0.168, CURB + 0.47, z + sz * 0.168, yy, -0.2); B.sign.push(g);
  }
  addCircle(x + fx * 0, z, 0.35, 0.95, 'aframe');
}
function phoneBooth(sd, s) {
  const [x, z] = P(sd, s, SW - 0.6), yaw = sd.yawRoad;
  box(1.0, 0.1, 1.0, x, CURB + 0.05, z, yaw, 0x55595e);
  box(1.04, 0.16, 1.04, x, CURB + 2.32, z, yaw, 0x5d6a62);
  GL(xf(new THREE.BoxGeometry(1.06, 0.1, 1.06), x, CURB + 2.18, z, yaw), 0x9fe3b0, 1.0);
  const tx = sd.tx, tz = sd.tz, nx = sd.nx, nz = sd.nz;
  for (const a of [-1, 1]) for (const b of [-1, 1]) vcyl(0.035, 0.035, CURB + 0.1, CURB + 2.25, x + tx * a * 0.48 + nx * b * 0.48, z + tz * a * 0.48 + nz * b * 0.48, 0x5d6a62, 6);
  for (let k = 0; k < 4; k++) {
    const yy = yaw + k * Math.PI / 2, gx = x + Math.sin(yy) * 0.485, gz = z + Math.cos(yy) * 0.485;
    const g = quadUV(0.9, 2.0, VA.BOOTH, VA_W, VA_H); xf(g, gx, CURB + 1.15, gz, yy); B.atlas.push(g);
  }
  addLamp(x, CURB + 2.0, z, 0x9fe3b0, 3, 0.6);
  pool(x, CURB + 0.025, z, 3, 3, 0, 0x9fe3b0, 0.3);
  sideCollider(sd, s - 0.5, s + 0.5, SW - 1.1, SW - 0.1, 2.4, 'booth');
}
function busStop(sd, s, r) {
  const yaw = sd.yawRoad, ry = sd.nx !== 0 ? Math.PI / 2 : 0;
  for (const a of [-1.9, 0, 1.9]) { const [x, z] = P(sd, s + a, 2.05); vcyl(0.045, 0.045, CURB, CURB + 2.55, x, z, 0x6f767d, 6); }
  { const [x, z] = P(sd, s, 1.3); box(4.3, 0.1, 1.75, x, CURB + 2.6, z, yaw, 0xb8bec4); GL(xf(new THREE.BoxGeometry(3.9, 0.02, 0.14), x, CURB + 2.54, z, yaw), 0xeaf2ff, 1.0); addLamp(x, CURB + 2.4, z, 0xeaf2ff, 3.5, 0.8); pool(x, CURB + 0.025, z, 5, 2.6, yaw, 0xeaf2ff, 0.35); }
  { const [x, z] = P(sd, s, 2.05); box(3.9, 1.8, 0.03, x, CURB + 1.25, z, yaw, C.glassDark); }
  { const [x, z] = P(sd, s, 1.75); box(2.6, 0.06, 0.38, x, CURB + 0.46, z, yaw, 0x8b6a48); for (const a of [-1.1, 1.1]) { const [lx, lz] = P(sd, s + a, 1.75); box(0.05, 0.45, 0.3, lx, CURB + 0.22, lz, yaw, 0x555a60); } }
  { // ad panel at the end (both faces, readable along the sidewalk)
    const [x, z] = P(sd, s + 2.05, 1.25);
    box(0.12, 1.95, 1.3, x, CURB + 1.15, z, yaw, 0x30353a);
    for (const f of [1, -1]) { const g = quadUV(1.18, 1.75, VA.ad(randInt(r, 0, 3)), VA_W, VA_H); const yy = Math.atan2(sd.tx * f, sd.tz * f); xf(g, x + sd.tx * f * 0.065, CURB + 1.15, z + sd.tz * f * 0.065, yy); B.atlas.push(g); }
    addLamp(x, CURB + 1.2, z, 0xffffff, 2.5, 0.5);
  }
  { const [x, z] = P(sd, s, 0.43); const g = quadUV(2.4, 0.26, VA.SHELTER, VA_W, VA_H); xf(g, x, CURB + 2.6, z, yaw); g.translate(0, 0, 0); B.atlas.push(g); }
  { const [x, z] = P(sd, s + 3.2, 0.45); vcyl(0.22, 0.2, CURB, CURB + 0.12, x, z, C.conDark, 8); signPost(x, z, Math.atan2(sd.tx, sd.tz), SIGN.BUS, 0.6, 0.6, CURB + 2.25, true, CURB + 2.6);
    const g = quadUV(0.34, 0.44, SIGN.TIME, SA_W, SA_H); xf(g, x + sd.tx * 0.05, CURB + 1.45, z + sd.tz * 0.05, Math.atan2(sd.tx, sd.tz)); B.sign.push(g); addCircle(x, z, 0.12, 2.6, 'sign'); }
  sideCollider(sd, s - 2.0, s + 2.0, 1.95, 2.15, 2.6, 'shelter');
  { const [x, z] = P(sd, s, 1.3); FURNITURE.push({ kind: 'busstop', x, z }); }
  sideCollider(sd, s + 1.95, s + 2.15, 0.6, 1.9, 2.1, 'shelter');
  void ry;
}

// ───────────────────────── v2 street furniture ─────────────────────────
/** Sign-atlas quad facing yaw, centred at (x,y,z); rotZ turns the art (banners are drawn sideways). */
function signQuad(w, h, rect, x, y, z, yaw, rotZ = 0) {
  const g = quadUV(w, h, rect, SA_W, SA_H); if (rotZ) g.rotateZ(rotZ); xf(g, x, y, z, yaw); B.sign.push(g); return g;
}
/** Grey-green utility cabinet against the lot line or by the kerb. o = offset from the kerb. */
function utilityCabinet(sd, s, o, r) {
  const [x, z] = P(sd, s, o), yaw = sd.yawRoad + (o > SW / 2 ? 0 : Math.PI), wide = r() < 0.5;
  const w = wide ? 1.1 : 0.7, h = wide ? 1.25 : 1.45, d = 0.42, col = pick(r, [0x8e9a93, 0x9aa0a2, 0x7f8c84, 0xa29f92]);
  box(w + 0.06, 0.12, d + 0.06, x, CURB + 0.06, z, yaw, C.conDark);
  box(w, h, d, x, CURB + 0.12 + h / 2, z, yaw, col);
  box(w + 0.05, 0.05, d + 0.08, x, CURB + 0.14 + h, z, yaw, 0x6b736f);
  const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = Math.cos(yaw), lz = -Math.sin(yaw);
  if (wide) box(0.015, h - 0.12, 0.01, x + fx * (d / 2 + 0.004), CURB + 0.12 + h / 2, z + fz * (d / 2 + 0.004), yaw, 0x3a3e3c); // door seam
  for (const a of wide ? [-0.3, 0.3] : [0.22]) box(0.03, 0.12, 0.03, x + fx * (d / 2 + 0.015) + lx * a, CURB + 0.12 + h * 0.55, z + fz * (d / 2 + 0.015) + lz * a, yaw, 0x2a2c2e);
  for (let k = 0; k < 4; k++) box(w * 0.5, 0.012, 0.01, x + fx * (d / 2 + 0.004) - lx * w * 0.18, CURB + 0.32 + k * 0.05, z + fz * (d / 2 + 0.004) - lz * w * 0.18, yaw, 0x4d5452); // louvres
  signQuad(0.34, 0.17, ST_CAB, x + fx * (d / 2 + 0.006) - lx * w * 0.16, CURB + 0.12 + h * 0.74, z + fz * (d / 2 + 0.006) - lz * w * 0.16, yaw);
  const hw = w / 2 + 0.05, hd = d / 2 + 0.05, ax = Math.abs(lx) * hw + Math.abs(fx) * hd, az = Math.abs(lz) * hw + Math.abs(fz) * hd;
  addBox(x - ax, z - az, x + ax, z + az, h + 0.2, 'cabinet');
  FURNITURE.push({ kind: 'cabinet', x, z });
}
const BAG_COLS = [0xe8ebee, 0xdfe6ee, 0xcfd8e0, 0xe9e2c8, 0xf2f2f2, 0xc8d4dc, 0x3a3c40];
/** Rubbish collection point: a pile of bags under a green net, a sign on a stand. */
function rubbishPoint(sd, s, r) {
  const [x, z] = P(sd, s, 0.85), tx = sd.tx, tz = sd.tz, nx = sd.nx, nz = sd.nz, n = randInt(r, 9, 13);
  for (let k = 0; k < n; k++) {
    const a = rand(r, -0.8, 0.8), b = rand(r, -0.36, 0.36), rad = rand(r, 0.25, 0.36), stack = k > 7 ? 0.28 : 0;
    const g = new THREE.SphereGeometry(rad, 7, 5); g.scale(rand(r, 0.9, 1.25), rand(r, 0.62, 0.82), rand(r, 0.85, 1.1));
    g.rotateY(r() * 3); xf(g, x + tx * a + nx * b, CURB + rad * 0.62 + stack, z + tz * a + nz * b); S(g, pick(r, BAG_COLS));
    S(xf(new THREE.ConeGeometry(0.05, 0.12, 5), x + tx * a + nx * b, CURB + rad * 1.25 + stack, z + tz * a + nz * b), 0xd9dde0); // knot
  }
  // net: a draped mesh of thin green cords over the pile
  const net = 0x2f9a52, NH = 0.78;
  for (let k = -4; k <= 4; k++) {
    const a = k * 0.23;
    tube(0.016, x + tx * a - nx * 0.56, CURB + 0.03, z + tz * a - nz * 0.56, x + tx * a, CURB + NH, z + tz * a, net, 3);
    tube(0.016, x + tx * a, CURB + NH, z + tz * a, x + tx * a + nx * 0.56, CURB + 0.03, z + tz * a + nz * 0.56, net, 3);
  }
  for (const b of [-0.4, -0.2, 0, 0.2, 0.4]) { const y = CURB + NH - Math.abs(b) * 1.3; tube(0.016, x - tx * 1.02 + nx * b, y, z - tz * 1.02 + nz * b, x + tx * 1.02 + nx * b, y, z + tz * 1.02 + nz * b, net, 3); }
  const [sx, sz] = P(sd, s + 1.25, 1.35), yaw = sd.yawRoad;
  vcyl(0.02, 0.02, CURB, CURB + 1.05, sx, sz, C.steel, 4);
  box(0.46, 0.25, 0.02, sx, CURB + 1.0, sz, yaw, 0xdddddd);
  signQuad(0.44, 0.22, ST_TRASH, sx + Math.sin(yaw) * 0.012, CURB + 1.0, sz + Math.cos(yaw) * 0.012, yaw);
  addCircle(x, z, 0.75, 0.6, 'trash');
  FURNITURE.push({ kind: 'trash', x, z });
}
/** Stacked plastic drink crates by a shop door. */
function crates(x, z, yaw, r) {
  const n = randInt(r, 2, 4), cols = [0xd8b216, 0xb8262a, 0x2a5ea8, 0x2f8a46];
  const base = pick(r, cols);
  for (let k = 0; k < n; k++) {
    const col = r() < 0.75 ? base : pick(r, cols), y = CURB + 0.15 + k * 0.29, j = rand(r, -0.04, 0.04);
    box(0.46, 0.28, 0.36, x + j, y, z - j, yaw + rand(r, -0.06, 0.06), col);
    box(0.4, 0.02, 0.3, x + j, y + 0.13, z - j, yaw, 0x1c1c1c);
  }
  addCircle(x, z, 0.3, 0.3 + n * 0.29, 'crates');
}
/** Two banners hung from a street lamp, readable along the pavement. */
function lampBanners(x, z, sd, k) {
  const ny = Math.atan2(sd.tx, sd.tz), bx = x + sd.nx * 0.42, bz = z + sd.nz * 0.42;
  tube(0.018, x, 5.55, z, x + sd.nx * 0.7, 5.55, z + sd.nz * 0.7, C.lampPoleSt, 4);
  tube(0.018, x, 4.38, z, x + sd.nx * 0.7, 4.38, z + sd.nz * 0.7, C.lampPoleSt, 4);
  const rect = SA.strip(k % BANNER_N);
  FURNITURE.push({ kind: 'banner', x: bx, z: bz });
  signQuad(1.1, 0.5, rect, bx + sd.tx * 0.006, 4.96, bz + sd.tz * 0.006, ny, Math.PI / 2);
  signQuad(1.1, 0.5, rect, bx - sd.tx * 0.006, 4.96, bz - sd.tz * 0.006, ny + Math.PI, Math.PI / 2);
}
/** Low steel bicycle rack along a parked-bike row. */
function bikeRack(sd, s0, s1) {
  const o = SW - 1.42, [ax, az] = P(sd, s0, o), [bx, bz] = P(sd, s1, o);
  tube(0.022, ax, CURB + 0.32, az, bx, CURB + 0.32, bz, 0x9da3a9, 5);
  const n = Math.max(1, Math.round((s1 - s0) / 1.2));
  for (let k = 0; k <= n; k++) { const [x, z] = P(sd, s0 + (s1 - s0) * k / n, o); vcyl(0.02, 0.02, CURB, CURB + 0.32, x, z, 0x9da3a9, 4); }
}
/** Small roadworks site on the pavement: barrier fence, cones, steel plate, generator, lit arrow board facing traffic. */
function roadworks(sd, s, r) {
  const o0 = 0.35, o1 = 1.75, s0 = s, s1 = s + 5.6, yaw = sd.yawRoad;
  const post = (ss, oo) => { const [x, z] = P(sd, ss, oo); box(0.32, 0.06, 0.32, x, CURB + 0.03, z, yaw, 0x2b2b2b); vcyl(0.025, 0.025, CURB, CURB + 1.0, x, z, 0xd9d9d9, 4); };
  const panel = (a, b, oa, ob) => { // yellow/black striped barrier between two points
    const [x0, z0] = P(sd, a, oa), [x1, z1] = P(sd, b, ob), L = Math.hypot(x1 - x0, z1 - z0), yy = Math.atan2(z1 - z0, x1 - x0);
    const n = Math.max(2, Math.round(L / 0.3));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      for (const y of [0.85, 0.42]) box(L / n * 0.99, 0.18, 0.025, x, CURB + y, z, -yy, k % 2 ? 0x151515 : 0xf2c400);
    }
  };
  for (const [a, oo] of [[s0, o0], [s0, o1], [s1, o0], [s1, o1], [(s0 + s1) / 2, o1], [(s0 + s1) / 2, o0]]) post(a, oo);
  panel(s0, s0, o0, o1); panel(s1, s1, o0, o1); panel(s0, (s0 + s1) / 2, o1, o1); panel((s0 + s1) / 2, s1, o1, o1);
  panel(s0, (s0 + s1) / 2, o0, o0); panel((s0 + s1) / 2, s1, o0, o0);
  { const [x, z] = P(sd, s0 + 2.2, 1.05); box(2.2, 0.025, 1.0, x, CURB + 0.012, z, yaw, 0x3d3f42); } // steel plate
  { const [x, z] = P(sd, s0 + 4.3, 1.05); box(0.75, 0.55, 0.5, x, CURB + 0.28, z, yaw, 0xc9461d); box(0.6, 0.06, 0.4, x, CURB + 0.58, z, yaw, 0x222222); }
  { const [x, z] = P(sd, s0 + 1.0, 1.0); for (let k = 0; k < 3; k++) box(0.6, 0.12, 0.25, x, CURB + 0.06 + k * 0.12, z, yaw + k * 0.3, 0x8a8478); } // sandbags
  for (const ss of [s0 - 0.7, s1 + 0.7, s0 - 1.6]) { const [x, z] = P(sd, ss, 0.55); trafficCone(x, z, r); }
  // arrow board on two legs before the site, facing oncoming kerb-side traffic
  // kerb-side traffic keeps the kerb on its left: forward = (−n.z, n.x). The board stands upstream and faces the cars.
  const ft = -sd.nz * sd.tx + sd.nx * sd.tz, as = ft > 0 ? s0 - 2.6 : s1 + 2.6, [ax, az] = P(sd, as, 0.75);
  const boardYaw = Math.atan2(sd.nz, -sd.nx);
  for (const l of [-0.55, 0.55]) { const lx = ax + Math.cos(boardYaw) * l, lz = az - Math.sin(boardYaw) * l; vcyl(0.03, 0.03, CURB, CURB + 1.35, lx, lz, 0xd8d8d8, 4); }
  box(1.3, 0.95, 0.08, ax, CURB + 1.55, az, boardYaw, 0x101012);
  const fx = Math.sin(boardYaw), fz = Math.cos(boardYaw), lx = Math.cos(boardYaw), lz = -Math.sin(boardYaw);
  // chevron of lamps pointing towards the road (−n): arrow made of small glowing squares
  const pts = [[-0.45, 0.25], [-0.25, 0.12], [-0.05, 0], [-0.25, -0.12], [-0.45, -0.25], [0.15, 0.25], [0.35, 0.12], [0.55, 0], [0.35, -0.12], [0.15, -0.25]];
  const side = (lx * -sd.nx + lz * -sd.nz) > 0 ? 1 : -1; // +l points to the road?
  for (const [a, b] of pts) GL(xf(new THREE.BoxGeometry(0.075, 0.075, 0.02), ax + fx * 0.045 + lx * a * side * 0.95, CURB + 1.55 + b * 1.4, az + fz * 0.045 + lz * a * side * 0.95, boardYaw), 0xffa21c, 1.2);
  addLamp(ax + fx * 0.3, CURB + 1.5, az + fz * 0.3, 0xffa21c, 3, 0.7);
  pool(ax + fx * 1.2, CURB + 0.025, az + fz * 1.2, 3, 3, 0, 0xffa21c, 0.35);
  { const [x, z] = P(sd, s0 - 0.2, SW - 0.9); aFrame(x, z, sd.yawRoad, 6); }
  sideCollider(sd, s0, s1, o0 - 0.05, o1 + 0.05, 1.1, 'works');
  addCircle(ax, az, 0.7, 2.0, 'works');
  { const [x, z] = P(sd, s0 + 2.8, 1.05); FURNITURE.push({ kind: 'works', x, z, bx: ax, bz: az }); }
}

// ───────────────────────── traffic + pedestrian signals ─────────────────────────
const lensMats = [], lensMeta = []; // per lens: colour index
const pedMats = [];
const cornerPoles = new Map();
function cornerPole(n, sx, sz) {
  const key = n.id * 4 + (sx > 0 ? 1 : 0) + (sz > 0 ? 2 : 0);
  if (cornerPoles.has(key)) return cornerPoles.get(key);
  const x = n.x + sx * (n.hx + 0.7), z = n.z + sz * (n.hz + 0.7);
  vcyl(0.19, 0.17, CURB, CURB + 0.35, x, z, C.conDark, 6);
  vcyl(0.115, 0.09, CURB, 6.35, x, z, C.sigPole, 6);
  S(xf(new THREE.SphereGeometry(0.1, 8, 4), x, 6.36, z), C.sigPole);
  const inside = Math.abs(x) < 254 && Math.abs(z) < 254;
  if (inside) {
    // street-name plates: facing (sx,0) names the N–S road, facing (0,sz) names the E–W road
    for (const [fx, fz, idx, y] of [[sx, 0, n.i, 4.05], [0, sz, 7 + n.j, 3.6]]) {
      const yaw = Math.atan2(fx, fz);
      box(1.3, 0.34, 0.03, x + fx * 0.13, y, z + fz * 0.13, yaw, 0x8a9096);
      const g = quadUV(1.28, 0.32, SA.name(idx), SA_W, SA_H); xf(g, x + fx * 0.147, y, z + fz * 0.147, yaw); B.sign.push(g);
    }
    // push-button box
    const yaw = Math.atan2(-sx, -sz) + Math.PI / 4 * 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    box(0.16, 0.24, 0.08, x + fx * 0.15, 1.25, z + fz * 0.15, yaw, 0xe2b519);
    const g = quadUV(0.13, 0.18, SIGN.PUSH, SA_W, SA_H); xf(g, x + fx * 0.191, 1.25, z + fz * 0.191, yaw); B.sign.push(g);
  }
  addCircle(x, z, 0.17, 6.3, 'signal');
  const rec = { x, z }; cornerPoles.set(key, rec); return rec;
}
const sgn = v => (v > 0.5 ? 1 : v < -0.5 ? -1 : 0);
function vehicleHead(n, e, near) {
  const sx = e.dx !== 0 ? (near ? -e.dx : e.dx) : sgn(e.lx);
  const sz = e.dz !== 0 ? (near ? -e.dz : e.dz) : sgn(e.lz);
  const pole = cornerPole(n, sx, sz);
  const fromKerb = e.road.cls === 'avenue' ? 4.7 : e.road.cls === 'street' ? 2.3 : 1.6;
  const ax = -e.lx, az = -e.lz, reach = 0.7 + fromKerb, yArm = near ? 5.95 : 5.75;
  tube(0.06, pole.x, yArm, pole.z, pole.x + ax * (reach + 0.8), yArm, pole.z + az * (reach + 0.8), C.sigPole, 6);
  tube(0.032, pole.x, yArm - 1.1, pole.z, pole.x + ax * 1.7, yArm, pole.z + az * 1.7, C.sigPole, 5);
  const hx = pole.x + ax * reach, hz = pole.z + az * reach, hy = yArm - 0.48, yaw = Math.atan2(-e.dx, -e.dz), fx = -e.dx, fz = -e.dz;
  for (const o of [-0.45, 0.45]) tube(0.018, hx + e.lx * o, hy + 0.2, hz + e.lz * o, hx + e.lx * o, yArm, hz + e.lz * o, C.sigPole, 4);
  box(1.34, 0.44, 0.17, hx, hy, hz, yaw, C.sigHead);
  box(1.28, 0.38, 0.02, hx + fx * 0.086, hy, hz + fz * 0.086, yaw, C.sigDark);
  const i0 = lensMats.length;
  [0.43, 0, -0.43].forEach((o, ci) => {
    const lx = hx + e.lx * o + fx * 0.1, lz = hz + e.lz * o + fz * 0.1;
    box(0.36, 0.02, 0.2, lx + fx * 0.08, hy + 0.175, lz + fz * 0.08, yaw, C.sigHead, 0.12);
    lensMats.push(new THREE.Matrix4().compose(_v.set(lx, hy, lz), _q.setFromEuler(_e.set(0, yaw, 0, 'YXZ')), _one));
    lensMeta.push(ci);
  });
  n._vh.push({ axis: e.axis, i0 });
  info.signalHeads++;
}
function pedHead(n, key, x, z, yaw, withPole) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  let hx = x, hz = z;
  if (withPole) { vcyl(0.07, 0.06, CURB, 3.55, x, z, C.sigPole, 6); addCircle(x, z, 0.1, 3.5, 'signal'); }
  hx = x + fx * 0.2; hz = z + fz * 0.2;
  box(0.08, 0.06, 0.2, x + fx * 0.1, 3.25, z + fz * 0.1, yaw, C.sigPole);
  box(0.08, 0.06, 0.2, x + fx * 0.1, 2.65, z + fz * 0.1, yaw, C.sigPole);
  box(0.46, 0.92, 0.2, hx, 2.95, hz, yaw, C.sigHead);
  for (const dy of [0.23, -0.23]) box(0.42, 0.02, 0.16, hx + fx * 0.17, 2.95 + dy + 0.2, hz + fz * 0.17, yaw, C.sigHead, 0.15);
  const i = pedMats.length;
  pedMats.push([hx + fx * 0.102, hz + fz * 0.102, yaw]);
  n._ph.push({ key, i });
  info.pedHeads++;
}
function buildSignals() {
  for (const n of NODES) { n._vh = []; n._ph = []; }
  for (const n of NODES) {
    for (const e of EDGES) if (e.to === n.id) { vehicleHead(n, e, false); if (n.scramble) vehicleHead(n, e, true); }
    for (const cw of crosswalks(n)) {
      if (cw.axis === 'diag') {
        const sx = Math.sign(cw.ax - n.x), sz = Math.sign(cw.az - n.z), pole = cornerPole(n, sx, sz);
        const ux = cw.bx - cw.ax, uz = cw.bz - cw.az;
        pedHead(n, 'scramble', pole.x, pole.z, Math.atan2(ux, uz), false);
        continue;
      }
      const key = cw.axis === 'ns' ? 'pedNS' : 'pedEW';
      const L = Math.hypot(cw.bx - cw.ax, cw.bz - cw.az), ux = (cw.bx - cw.ax) / L, uz = (cw.bz - cw.az) / L;
      let px = -uz, pz = ux;
      if (((cw.ax + cw.bx) / 2 - n.x) * px + ((cw.az + cw.bz) / 2 - n.z) * pz < 0) { px = -px; pz = -pz; }
      for (const end of [0, 1]) {
        const ex = end ? cw.bx : cw.ax, ez = end ? cw.bz : cw.az, dx = end ? -ux : ux, dz = end ? -uz : uz;
        const x = ex - dx * 0.55 + px * (CW_W / 2 + 0.6), z = ez - dz * 0.55 + pz * (CW_W / 2 + 0.6);
        pedHead(n, key, x, z, Math.atan2(dx, dz), true);
      }
    }
  }
}

// ───────────────────────── stop signs, mirrors at lane approaches ─────────────────────────
function laneApproachSigns(r) {
  for (const e of EDGES) {
    if (e.road.cls !== 'lane') continue;
    const n = NODES[e.to], along = (e.axis === 'ns' ? n.hz : n.hx) + STOP_BACK - 0.3;
    const yaw = Math.atan2(-e.dx, -e.dz);
    const bx = n.x - e.dx * along, bz = n.z - e.dz * along;
    { // 止まれ on the driver's left kerb
      const x = bx + e.lx * (e.road.hw + 0.45), z = bz + e.lz * (e.road.hw + 0.45);
      if (!keepBlocked(x, z, 0.1)) { signPost(x, z, yaw, SIGN.STOP, 0.8, 0.8, 2.25, true, 2.5); addCircle(x, z, 0.06, 2.5, 'sign'); }
    }
    { // orange convex mirror on the right kerb, angled towards the cross street
      const x = bx - e.lx * (e.road.hw + 0.4), z = bz - e.lz * (e.road.hw + 0.4);
      if (!poiClear(x, z, 0.3)) continue;
      vcyl(0.045, 0.04, CURB, 3.0, x, z, C.mirror, 6);
      for (const k of [-1, 1]) {
        if (k === 1 && r() < 0.5) continue;
        const my = yaw + k * 0.55, mx = Math.sin(my), mz = Math.cos(my);
        tube(0.02, x, 2.85, z, x + mx * 0.25, 2.85, z + mz * 0.25, C.mirror, 4);
        const cx = x + mx * 0.3 + k * 0, cz = z + mz * 0.3;
        S(xf(new THREE.CylinderGeometry(0.4, 0.4, 0.06, 18), cx, 2.85, cz, my, Math.PI / 2 - 0.12), C.mirror);
        S(xf(new THREE.SphereGeometry(0.36, 14, 6, 0, Math.PI * 2, 0, 0.5), cx + mx * 0.0, 2.85, cz + mz * 0.0, my, Math.PI / 2 - 0.12), 0xd4dde4);
      }
      addCircle(x, z, 0.06, 3, 'sign');
    }
  }
}

// ───────────────────────── guard pipes, bollards ─────────────────────────
function guardRails(sd, r) {
  if (sd.road.cls === 'lane') return;
  const gaps = [[-1, 7.0], [sd.L - 7.0, sd.L + 1], ...sd.drives];
  for (const o of sd.occ) if (o.z === 'r') gaps.push([o.s0, o.s1]);
  gaps.sort((a, b) => a[0] - b[0]);
  // free intervals
  const runs = []; let cur = 0;
  for (const [a, b] of gaps) { if (a > cur) runs.push([cur, a]); cur = Math.max(cur, b); }
  if (cur < sd.L) runs.push([cur, sd.L]);
  const three = sd.road.cls === 'avenue', o = 0.28;
  // v2 variety: colour by district (white downtown, moss green in the residential streets, brown by the shrine and park)
  const k = sd.b.kind, col = k === 'R' ? 0x7d9a7a : (k === 'S' || k === 'P') ? 0x6e5646 : k === 'O' ? 0xc9ced3 : C.rail;
  const panel = !three && (k === 'N' || k === 'M') && ((sd.b.id + sd.road.i) % 3 === 0);
  for (const [a0, b0] of runs) {
    let a = a0;
    while (b0 - a > 2.2) {
      const b = Math.min(b0, a + rand(r, 14, 24));
      if (b - a >= 2.2) rail(sd, a, b, o, three, col, panel);
      a = b + 2.4;
    }
  }
}
function rail(sd, a, b, o, three, col = C.rail, panel = false) {
  const n = Math.ceil((b - a) / 1.9);
  for (let k = 0; k <= n; k++) {
    const s = a + (b - a) * k / n, [x, z] = P(sd, s, o), end = k === 0 || k === n;
    vcyl(end ? 0.035 : 0.028, end ? 0.035 : 0.028, CURB, CURB + 0.82, x, z, col, 4);
  }
  const [ax, az] = P(sd, a, o), [bx, bz] = P(sd, b, o);
  if (panel) { // pedestrian fence: top rail + a perforated panel strip (one thin box per bay) with a reflector stripe
    tube(0.024, ax, CURB + 0.8, az, bx, CURB + 0.8, bz, col, 6, true);
    const yaw = Math.atan2(sd.tx, sd.tz) + Math.PI / 2;
    for (let k = 0; k < n; k++) {
      const sm = a + (b - a) * (k + 0.5) / n, [x, z] = P(sd, sm, o), L = (b - a) / n - 0.08;
      box(L, 0.42, 0.012, x, CURB + 0.48, z, yaw, 0x6f7479);
      box(L, 0.05, 0.016, x, CURB + 0.66, z, yaw, 0xd8dde2);
    }
  } else for (const y of three ? [0.8, 0.52, 0.24] : [0.8, 0.45]) tube(0.024, ax, CURB + y, az, bx, CURB + y, bz, col, 6, true);
  // curved end caps
  for (const [x, z] of [[ax, az], [bx, bz]]) S(xf(new THREE.SphereGeometry(0.04, 5, 3), x, CURB + 0.82, z), col);
  sideCollider(sd, a, b, o - 0.06, o + 0.06, 0.85, 'rail');
}
function cornerBollards() {
  for (const n of NODES) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const kx = n.x + sx * n.hx, kz = n.z + sz * n.hz;
    if (Math.abs(kx) > 254 || Math.abs(kz) > 254) continue;
    for (const [ox, oz] of [[0.28, 0.85], [0.85, 0.28], [0.3, 0.3]]) {
      const x = kx + sx * ox, z = kz + sz * oz;
      if (keepBlocked(x, z, 0.1)) continue;
      const style = (n.id * 7 + (sx + 1) * 3 + (sz + 1)) % 5;
      if (style === 3) { // dark steel post with a reflective band
        vcyl(0.055, 0.055, CURB, CURB + 0.85, x, z, 0x2e3236, 6);
        vcyl(0.058, 0.058, CURB + 0.68, CURB + 0.74, x, z, 0xd8dde2, 6);
        S(xf(new THREE.CylinderGeometry(0.03, 0.06, 0.04, 6), x, CURB + 0.87, z), 0x2e3236);
      } else if (style === 4) { // granite block
        box(0.2, 0.62, 0.2, x, CURB + 0.31, z, Math.PI / 4 * (sx * sz), 0x8b8983);
        box(0.22, 0.04, 0.22, x, CURB + 0.64, z, Math.PI / 4 * (sx * sz), 0x6f6d68);
      } else {
        vcyl(0.075, 0.07, CURB, CURB + 0.78, x, z, C.bollard, 6);
        vcyl(0.078, 0.078, CURB + 0.62, CURB + 0.68, x, z, 0xe8c21c, 6);
        S(xf(new THREE.SphereGeometry(0.07, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), x, CURB + 0.78, z), C.bollard);
      }
      addCircle(x, z, 0.08, 0.8, 'bollard');
    }
  }
}

// ───────────────────────── populate every side ─────────────────────────
function populate() {
  const r = rng(20261206);
  buildKeepClear();
  for (const b of BLOCKS) {
    mkSide(b, 'n', ZROADS[b.j], b.x0, b.z0, 1, 0, 0, 1, b.x1 - b.x0);
    mkSide(b, 's', ZROADS[b.j + 1], b.x0, b.z1, 1, 0, 0, -1, b.x1 - b.x0);
    mkSide(b, 'w', XROADS[b.i], b.x0, b.z0, 0, 1, 1, 0, b.z1 - b.z0);
    mkSide(b, 'e', XROADS[b.i + 1], b.x1, b.z0, 0, 1, -1, 0, b.z1 - b.z0);
  }
  for (const sd of SIDES) {
    occupy(sd, 0, 7.4, 'kr'); occupy(sd, sd.L - 7.4, sd.L, 'kr');
    occupy(sd, 0, 2.5, 'm'); occupy(sd, sd.L - 2.5, sd.L, 'm');
    occupy(sd, 0, 5.8, 'l'); occupy(sd, sd.L - 5.8, sd.L, 'l'); // crosswalk mouths stay clear of vending, bikes, A-frames, booths
    for (const rr of sd.b.reserved) {
      const sp = rectSpan(sd, rr); if (!sp) continue;
      occupy(sd, sp[0] - 0.9, sp[1] + 0.9, 'klrm'); sd.drives.push([sp[0] - 0.6, sp[1] + 0.6]);
    }
  }
  reserveKeepOnSides();
  reserveTowerOnSides();
  const nearScramble = (x, z) => Math.hypot(x, z) < 48;
  // 1) utility poles on streets and lanes (one side per road)
  for (const sd of SIDES) {
    const cls = sd.road.cls; if (cls === 'avenue') continue;
    const mySide = sd.ring ? true : ((sd.road.i % 2 === 0) === sd.pos);
    if (!mySide) continue;
    const step = cls === 'lane' ? 21 : 27;
    let s = cls === 'lane' ? 8.5 : 12;
    let k = 0;
    while (s < sd.L - 8) {
      let placed = false;
      for (const d of [0, 1.5, -1.5, 3]) {
        const ss = s + d, [x, z] = P(sd, ss, 0.6);
        if (free(sd, ss - 0.6, ss + 0.6, 'k') && poiClear(x, z, 0.3) && !nearScramble(x, z)) {
          utilityPole(sd, ss, cls === 'lane', k % 3 === 1, r); occupy(sd, ss - 0.6, ss + 0.6, 'k'); placed = true; break;
        }
      }
      if (placed) k++;
      s += step + rand(r, -2, 2);
    }
  }
  // 2) street lamps
  for (const sd of SIDES) {
    const cls = sd.road.cls; if (cls === 'lane') continue;
    let step, s;
    if (cls === 'avenue') { step = 30; s = sd.pos ? 10 : 25; }
    else if (sd.ring) { step = 24; s = 11; }
    else { step = 44; s = sd.pos ? 11 : 33; }
    const col = cls === 'street' ? (sd.road.i % 2 ? LIGHT.street : LIGHT.street2) : LIGHT.avenue;
    for (; s < sd.L - 7.5; s += step) {
      for (const d of [0, 2.5, -2.5, 5]) {
        const ss = s + d, [x, z] = P(sd, ss, 0.55);
        if (ss < 7.5 || ss > sd.L - 7.5) continue;
        if (!free(sd, ss - 0.7, ss + 0.7, 'k') || !poiClear(x, z, 0.3)) continue;
        if (cls === 'avenue') lampAvenue(sd, ss); else lampStreet(sd, ss, col);
        if (cls !== 'avenue' && 'MNC'.includes(sd.b.kind) && G.quality?.level !== 'low') lampBanners(x, z, sd, sd.b.id + sd.road.i);
        occupy(sd, ss - 0.7, ss + 0.7, 'k'); break;
      }
    }
  }
  // 3) bus stops on avenues
  for (const sd of SIDES) {
    if (sd.road.cls !== 'avenue' || sd.L < 50 || r() > 0.42) continue;
    for (let t = 0; t < 4; t++) {
      const s = sd.L * rand(r, 0.3, 0.62), [x, z] = P(sd, s, 1.2);
      if (free(sd, s - 2.6, s + 3.6, 'k') && free(sd, s - 2.6, s + 3.6, 'm') && poiClear(x, z, 2.5) && !nearScramble(x, z)) {
        busStop(sd, s, r); occupy(sd, s - 2.6, s + 3.6, 'kmr'); break;
      }
    }
  }
  // 4) avenue trees + planters
  for (const sd of SIDES) {
    if (sd.road.cls !== 'avenue') continue;
    const kind = sd.road.name.startsWith('Chuo') ? 'zelkova' : 'ginkgo';
    for (let s = 9; s < sd.L - 8; s += 10) {
      const [x, z] = P(sd, s, 1.2);
      if (!free(sd, s - 1.0, s + 1.0, 'k') || !free(sd, s - 1.0, s + 1.0, 'm') || !poiClear(x, z, 1)) continue;
      streetTree(x, z, kind, r); occupy(sd, s - 1.0, s + 1.0, 'k');
    }
    for (let t = 0; t < 2; t++) {
      const s = rand(r, 10, sd.L - 10), [x, z] = P(sd, s, 1.2);
      if (free(sd, s - 1.1, s + 1.1, 'k') && free(sd, s - 1.1, s + 1.1, 'm') && poiClear(x, z, 1)) { planter(x, z, Math.atan2(sd.tz, -sd.tx) + Math.PI / 2 * 0, 1.8, r); occupy(sd, s - 1.1, s + 1.1, 'k'); }
    }
  }
  // 5) small kerb-side things: hydrant signs, post boxes, speed / no-parking / one-way signs, cones
  let cones = 0;
  for (const sd of SIDES) {
    const cls = sd.road.cls, trafficYaw = Math.atan2(sd.nz, -sd.nx); // faces traffic in the kerb-side lane
    const tryK = (w, fn) => {
      for (let t = 0; t < 5; t++) {
        const s = rand(r, 8, sd.L - 8), [x, z] = P(sd, s, 0.45);
        if (free(sd, s - w, s + w, 'k') && poiClear(x, z, w)) { fn(s, x, z); occupy(sd, s - w, s + w, 'k'); return true; }
      }
      return false;
    };
    if (r() < 0.3) tryK(0.4, (s, x, z) => { signPost(x, z, trafficYaw + Math.PI / 2 * (r() < 0.5 ? 1 : -1), SIGN.HYD, 0.5, 0.5, 2.15, true, 2.3); addCircle(x, z, 0.06, 2.3, 'sign'); });
    if (r() < (cls === 'lane' ? 0.25 : 0.4)) tryK(0.4, (s, x, z) => { const sp = cls === 'avenue' ? SIGN.SP50 : cls === 'street' ? (sd.road.i % 2 ? SIGN.SP40 : SIGN.SP30) : SIGN.SP20; signPost(x, z, trafficYaw, sp, 0.6, 0.6, 2.35, true, 2.5); addCircle(x, z, 0.06, 2.5, 'sign'); });
    if (cls !== 'avenue' && r() < 0.25) tryK(0.4, (s, x, z) => { signPost(x, z, trafficYaw, SIGN.NOPARK, 0.6, 0.6, 2.35, true, 2.5); addCircle(x, z, 0.06, 2.5, 'sign'); });
    if (cls === 'lane' && r() < 0.2) tryK(0.4, (s, x, z) => { signPost(x, z, trafficYaw, SIGN.ONEWAY, 0.6, 0.6, 2.4, false, 2.6); addCircle(x, z, 0.06, 2.6, 'sign'); });
    if (cls !== 'lane' && r() < 0.18) tryK(0.4, (s, x, z) => { signPost(x, z, trafficYaw, SIGN.CROSS, 0.6, 0.6, 2.4, false, 2.6); addCircle(x, z, 0.06, 2.6, 'sign'); });
    if (r() < 0.13) tryK(0.45, (s) => { const [x, z] = P(sd, s, 0.75); postBox(x, z, sd.yawRoad + Math.PI); });
    if (cones < 9 && r() < 0.06) tryK(2.4, (s) => { const n = randInt(r, 3, 5); for (let k = 0; k < n; k++) { const [x, z] = P(sd, s - 2 + k * 1.0, 0.5); trafficCone(x, z, r); } cones++; });
  }
  // 6) lot-line things: vending machines, bicycles, A-frames, phone booths, planters
  const VENDP = { N: 0.95, M: 0.85, C: 0.6, R: 0.75, O: 0.45, S: 0.7, P: 0.8 };
  const tryL = (sd, w, fn, o = SW - 0.5) => {
    for (let t = 0; t < 6; t++) {
      const s = rand(r, 3, sd.L - 3 - w), [x, z] = P(sd, s + w / 2, o);
      if (free(sd, s, s + w, 'l') && poiClear(x, z, w / 2)) { fn(s); return true; }
    }
    return false;
  };
  // beside parking lots
  for (const lot of PARKING) {
    const b = BLOCKS[lot.block];
    for (const sd of SIDES) {
      if (sd.b !== b) continue;
      const sp = rectSpan(sd, lot); if (!sp) continue;
      const cnt = randInt(r, 2, 3), w = cnt * 1.03 + 0.56;
      for (const s of [sp[1] + 0.95, sp[0] - 0.95 - w]) {
        const [x, z] = P(sd, s + w / 2, SW - 0.5);
        if (free(sd, s, s + w, 'l') && poiClear(x, z, w / 2)) { vendingRow(sd, s, cnt, true, r); break; }
      }
      // tall coin-parking sign at the driveway edge
      const ps = sp[0] - 0.3, [px, pz] = P(sd, ps, 0.5);
      if (poiClear(px, pz, 0.3)) {
        vcyl(0.05, 0.05, CURB, CURB + 3.2, px, pz, C.steel, 6);
        box(0.9, 0.9, 0.12, px, CURB + 3.4, pz, sd.yawRoad, 0x2a2c30);
        for (const f of [1, -1]) { const yy = sd.yawRoad + (f < 0 ? Math.PI : 0); const g = quadUV(0.84, 0.84, VA.PSIGN, VA_W, VA_H); xf(g, px + Math.sin(yy) * 0.062, CURB + 3.4, pz + Math.cos(yy) * 0.062, yy); B.atlas.push(g); }
        addLamp(px, CURB + 3.4, pz, 0xffe680, 2.5, 0.6);
        addCircle(px, pz, 0.07, 3.3, 'sign');
      }
    }
  }
  for (const sd of SIDES) {
    const kind = sd.b.kind, L = sd.L;
    const groups = Math.round(L / 70 * (VENDP[kind] ?? 0.5) + r() * 0.8);
    for (let g = 0; g < groups; g++) { const cnt = r() < 0.35 ? 1 : r() < 0.6 ? 2 : 3, bin = r() < 0.6; tryL(sd, cnt * 1.03 + (bin ? 0.56 : 0), s => vendingRow(sd, s, cnt, bin, r)); }
    const shoppy = kind === 'M' || kind === 'N' || kind === 'C';
    const nb = shoppy ? (r() < 0.75 ? 1 : 2) : (kind === 'R' && r() < 0.4 ? 1 : 0);
    for (let k = 0; k < nb; k++) { const n = randInt(r, 3, sd.b.j === 0 ? 9 : 7); tryL(sd, n * 0.56 + 0.4, s => bikeCluster(sd, s, n, r)); }
    if (shoppy) {
      const na = randInt(r, 1, kind === 'N' ? 4 : 2);
      for (let k = 0; k < na; k++) tryL(sd, 0.9, s => {
        const [x, z] = P(sd, s + 0.45, SW - 1.25), kind = pick(r, [0, 1, 2, 3, 4, 5, 7]); aFrame(x, z, sd.yawRoad, kind); occupy(sd, s, s + 0.9, 'l');
        if ([0, 1, 5, 7].includes(kind) && r() < 0.7 && free(sd, s + 1.0, s + 1.7, 'l')) {
          const [cx, cz] = P(sd, s + 1.35, SW - 0.3); if (poiClear(cx, cz, 0.35)) { crates(cx, cz, sd.yawRoad, r); occupy(sd, s + 1.0, s + 1.7, 'l'); }
        }
      }, SW - 1.25);
    }
    if ((kind === 'O' || kind === 'C') && r() < 0.5) tryL(sd, 2.0, s => { const [x, z] = P(sd, s + 1, SW - 0.45); planter(x, z, sd.yawRoad + Math.PI / 2, 1.9, r); occupy(sd, s, s + 2, 'l'); });
  }
  // a construction corner: cones + 工事中 board
  // phone booths (two): near the station and by the park
  let booths = 0;
  for (const sd of SIDES) {
    if (booths >= 2) break;
    const want = (sd.b.i === 2 && sd.b.j === 0 && sd.dir === 'n') || (sd.b.kind === 'P' && sd.dir === 'e');
    if (!want) continue;
    tryL(sd, 1.2, s => { phoneBooth(sd, s + 0.6); occupy(sd, s, s + 1.2, 'l'); booths++; });
  }
  // v2: utility cabinets, rubbish collection points, roadworks (own random stream so the v1 layout above is unchanged)
  {
    const r2 = rng(7272026), low = G.quality?.level === 'low';
    for (const sd of SIDES) {
      const cls = sd.road.cls, kind = sd.b.kind;
      if (r2() < (cls === 'avenue' ? 0.3 : 0.4)) {
        for (let t = 0; t < 5; t++) {
          const atLot = r2() < 0.55, s = rand(r2, 9, sd.L - 9), o = atLot ? SW - 0.32 : 0.5, zone = atLot ? 'l' : 'k';
          const [x, z] = P(sd, s, o);
          if (free(sd, s - 0.75, s + 0.75, zone) && poiClear(x, z, 0.8)) { utilityCabinet(sd, s, o, r2); occupy(sd, s - 0.75, s + 0.75, zone + (atLot ? '' : 'r')); break; }
        }
      }
      if (!low && cls !== 'avenue' && 'RMN'.includes(kind) && r2() < (kind === 'R' ? 0.55 : 0.35)) {
        for (let t = 0; t < 5; t++) {
          const s = rand(r2, 9, sd.L - 11), [x, z] = P(sd, s + 0.2, 0.9);
          if (free(sd, s - 1.1, s + 1.6, 'k') && free(sd, s - 1.1, s + 1.6, 'm') && poiClear(x, z, 1.4)) { rubbishPoint(sd, s, r2); occupy(sd, s - 1.1, s + 1.6, 'kmr'); break; }
        }
      }
    }
    let works = 0;
    const order = SIDES.filter(sd => sd.road.cls === 'street' && !sd.ring && sd.L > 50);
    for (let i = 0; i < order.length && works < 2; i++) {
      const sd = order[(i * 7 + 3) % order.length];
      if (Math.hypot(sd.ox, sd.oz) < 70) continue;
      for (let t = 0; t < 6; t++) {
        const s = rand(r2, 14, sd.L - 20), [x, z] = P(sd, s + 2.8, 1.0);
        if (free(sd, s - 3.6, s + 9, 'k') && free(sd, s - 3.6, s + 9, 'm') && free(sd, s - 1, s + 6.6, 'l') && poiClear(x, z, 5)) {
          roadworks(sd, s, r2); occupy(sd, s - 3.6, s + 9, 'kmr'); occupy(sd, s - 1, s + 6.6, 'l'); works++; break;
        }
      }
    }
    info.roadworks = works;
  }
  for (const sd of SIDES) guardRails(sd, r);
  cornerBollards();
  laneApproachSigns(r);
}

// ───────────────────────── baked lamp light (vertex attribute aLit) ─────────────────────────
const LCELL = 16, lampGrid = new Map();
function buildLampGrid() {
  for (const L of LAMPS) {
    if (L.I <= 0) continue;
    const k = Math.floor(L.x / LCELL) * 4096 + Math.floor(L.z / LCELL);
    if (!lampGrid.has(k)) lampGrid.set(k, []);
    lampGrid.get(k).push(L);
  }
}
function bakeLit(g, boost = 1) {
  const p = g.attributes.position, nrm = g.attributes.normal, cnt = p.count, a = new Float32Array(cnt * 3);
  for (let i = 0; i < cnt; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    const cx = Math.floor(x / LCELL), cz = Math.floor(z / LCELL);
    let r = 0, gg = 0, b = 0;
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const list = lampGrid.get((cx + ox) * 4096 + cz + oz); if (!list) continue;
      for (const L of list) {
        const dx = L.x - x, dy = L.y - y, dz = L.z - z, d2 = dx * dx + dy * dy + dz * dz, R2 = L.R * L.R;
        if (d2 > R2 * 5) continue;
        const d = Math.sqrt(d2) + 1e-4, ndl = (nx * dx + ny * dy + nz * dz) / d;
        const f = L.I * (0.15 + 0.85 * Math.max(0, ndl)) / (1 + d2 / R2) * (1 - d2 / (R2 * 5));
        r += L.c.r * f; gg += L.c.g * f; b += L.c.b * f;
      }
    }
    a[i * 3] = Math.min(r * boost, 2); a[i * 3 + 1] = Math.min(gg * boost, 2); a[i * 3 + 2] = Math.min(b * boost, 2);
  }
  g.setAttribute('aLit', new THREE.BufferAttribute(a, 3));
}
/** Additive light pools / glow quads: no fog (fog turns additive quads into pale blobs) and fade out with view distance. */
function fadeFar(mat, near, far) {
  mat.fog = false;
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, rr) => {
    if (prev) prev.call(mat, sh, rr);
    sh.vertexShader = 'varying float vFadeD;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vFadeD = -mvPosition.z;');
    sh.fragmentShader = 'varying float vFadeD;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.rgb *= 1.0 - smoothstep(' + near.toFixed(1) + ', ' + far.toFixed(1) + ', vFadeD);');
  };
  mat.customProgramCacheKey = () => pk + '|fadeFar' + near + '_' + far;
  mat.needsUpdate = true;
  return mat;
}
const U = { glow: { value: 0.8 } };
function litMaterial(params, key, fade = false) {
  const m = new THREE.MeshStandardMaterial(params);
  m.onBeforeCompile = sh => {
    sh.uniforms.uLitGlow = U.glow;
    sh.vertexShader = 'attribute vec3 aLit;\nvarying vec3 vLit;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLit = aLit;');
    sh.fragmentShader = 'uniform float uLitGlow;\nvarying vec3 vLit;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vLit * uLitGlow;');
    if (fade) { // round 3.1: small low props dissolve (screen-door dither) between SMALL_FADE0 and SMALL_FADE1 m, horizontally
      sh.vertexShader = 'varying vec2 vFadeXZ;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vFadeXZ = (modelMatrix * vec4(transformed, 1.0)).xz - cameraPosition.xz;');
      sh.fragmentShader = 'varying vec2 vFadeXZ;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' +
        ' { float fd = length(vFadeXZ); if (fd > ' + SMALL_FADE0.toFixed(1) + ') { float hn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));' +
        ' if (hn < (fd - ' + SMALL_FADE0.toFixed(1) + ') / ' + (SMALL_FADE1 - SMALL_FADE0).toFixed(1) + ') discard; } }');
    }
  };
  m.customProgramCacheKey = () => 'propsLit-' + key;
  return m;
}
const smallCells = []; // round 3.1: {m, x0, x1, z0, z1} — small-prop cells, hidden when wholly beyond SMALL_FADE1

// ───────────────────────── materials / meshes ─────────────────────────
const M = {};
let lensMesh = null, pedUp = null, pedDown = null, built = false, lastNight = -1, lastRain = -1;
const meshes = [];
const LENS_ON = [new THREE.Color().setRGB(0.05, 2.7, 1.7), new THREE.Color().setRGB(3.4, 1.8, 0.08), new THREE.Color().setRGB(3.8, 0.16, 0.08)];
const LENS_OFF = [new THREE.Color().setRGB(0.012, 0.035, 0.03), new THREE.Color().setRGB(0.04, 0.03, 0.01), new THREE.Color().setRGB(0.045, 0.012, 0.01)];
const PED_RED = new THREE.Color().setRGB(3.4, 0.22, 0.14), PED_GRN = new THREE.Color().setRGB(0.12, 2.8, 1.8), PED_OFF = new THREE.Color().setRGB(0.07, 0.07, 0.075);

function addMesh(geo, mat, opts = {}) {
  if (!geo.attributes.position || geo.attributes.position.count === 0) return null;
  const m = new THREE.Mesh(geo, mat);
  m.matrixAutoUpdate = false; m.updateMatrix();
  if (opts.layer !== undefined) m.layers.set(opts.layer);
  if (opts.cast) m.castShadow = !!G.quality?.shadows;
  if (opts.order !== undefined) m.renderOrder = opts.order;
  m.name = opts.name || 'props';
  if (opts.noMirror) m.userData.noMirror = true;
  G.scene.add(m); meshes.push(m); info.drawCalls++;
  return m;
}

export function init() {
  if (!G.scene) return;
  // textures
  const signTex = canvasTex(SA_W, SA_H, drawSignAtlas, { aniso: 8 });
  const vendTex = canvasTex(VA_W, VA_H, drawVendAtlas, { aniso: 8 });
  const poolTex = canvasTex(128, 128, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#fff'); g.addColorStop(0.18, '#c8c8c8'); g.addColorStop(0.42, '#5a5a5a'); g.addColorStop(0.7, '#161616'); g.addColorStop(1, '#000');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }, { aniso: 1 });
  const upTex = canvasTex(128, 128, c => drawPedFigure(c, false), { aniso: 4 });
  const downTex = canvasTex(128, 128, c => drawPedFigure(c, true), { aniso: 4 });

  M.solid = litMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }, 'solid');
  M.solidSmall = litMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }, 'solidS', true);
  const leafTex = canvasTex(256, 256, drawLeafAtlas, { aniso: 4 });
  M.leaf = litMaterial({ vertexColors: true, map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 }, 'leaf');
  M.glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  M.pool = new THREE.MeshBasicMaterial({ map: poolTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  fadeFar(M.pool, 55, 150);
  M.cone = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  fadeFar(M.cone, 45, 120);
  M.atlas = new THREE.MeshBasicMaterial({ map: vendTex });
  M.sign = new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.45, metalness: 0.1, alphaTest: 0.5 });
  M.lens = new THREE.MeshBasicMaterial({ color: 0xffffff });
  M.pedUp = new THREE.MeshBasicMaterial({ map: upTex });
  M.pedDown = new THREE.MeshBasicMaterial({ map: downTex });
  M.wire = new THREE.LineBasicMaterial({ color: 0x1a1c21 });

  populate();
  buildSignals();
  buildWires();
  buildLampGrid();

  for (let i = 0; i < NCH * NCH; i++) {
    if (B.solid[i].length) { const g = mergeGeos(B.solid[i]); bakeLit(g, 1); addMesh(g, M.solid, { cast: false, name: 'props-solid' }); }
    if (B.leaf[i].length) { const g = mergeGeos(B.leaf[i]); bakeLit(g, 0.6); addMesh(g, M.leaf, { cast: true, name: 'props-leaf' }); }
  }
  smallCells.length = 0;
  for (let i = 0; i < NSM * NSM; i++) {
    if (!B.small[i].length) continue;
    const g = mergeGeos(B.small[i]); bakeLit(g, 1);
    const m = addMesh(g, M.solidSmall, { cast: false, name: 'props-solid-small', noMirror: true });
    if (!m) continue;
    const ix = i % NSM, iz = (i / NSM) | 0;
    smallCells.push({ m, x0: CH0 + ix * CSM, x1: CH0 + (ix + 1) * CSM, z0: CH0 + iz * CSM, z1: CH0 + (iz + 1) * CSM });
    info.smallTris = (info.smallTris || 0) + (g.index ? g.index.count : g.attributes.position.count) / 3;
  }
  for (let i = 0; i < meshes.length; i++) if (meshes[i].material === M.solid) info.solidTris = (info.solidTris || 0) + (meshes[i].geometry.index ? meshes[i].geometry.index.count : meshes[i].geometry.attributes.position.count) / 3;
  addMesh(mergeGeos(B.glow), M.glow, { name: 'props-glow' });
  addMesh(mergeGeos(B.atlas), M.atlas, { name: 'props-vending', noMirror: true });
  addMesh(mergeGeos(B.sign), M.sign, { name: 'props-signs', noMirror: true });
  addMesh(mergeGeos(B.pool), M.pool, { layer: LAYER.FX, order: 2, name: 'props-pools' });
  addMesh(mergeGeos(B.cone), M.cone, { layer: LAYER.FX, order: 3, name: 'props-cones' });
  {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wirePos, 3));
    const lines = new THREE.LineSegments(g, M.wire); lines.matrixAutoUpdate = false; lines.name = 'props-wires';
    G.scene.add(lines); meshes.push(lines); info.drawCalls++;
  }
  // lenses
  lensMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.135, 18), M.lens, lensMats.length);
  lensMats.forEach((m, i) => { lensMesh.setMatrixAt(i, m); lensMesh.setColorAt(i, LENS_OFF[lensMeta[i]]); });
  lensMesh.name = 'props-lenses'; G.scene.add(lensMesh); info.drawCalls++;
  pedUp = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.34), M.pedUp, pedMats.length);
  pedDown = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.34), M.pedDown, pedMats.length);
  const m4 = new THREE.Matrix4();
  pedMats.forEach(([x, z, yaw], i) => {
    _q.setFromEuler(_e.set(0, yaw, 0, 'YXZ'));
    pedUp.setMatrixAt(i, m4.compose(_v.set(x, 3.18, z), _q, _one)); pedUp.setColorAt(i, PED_OFF);
    pedDown.setMatrixAt(i, m4.compose(_v.set(x, 2.72, z), _q, _one)); pedDown.setColorAt(i, PED_OFF);
  });
  pedUp.name = 'props-ped-up'; pedDown.name = 'props-ped-down'; pedUp.userData.noMirror = pedDown.userData.noMirror = true;
  G.scene.add(pedUp, pedDown); info.drawCalls += 2;
  for (const im of [lensMesh, pedUp, pedDown]) { im.computeBoundingSphere(); }
  built = true;
  update(0);
  applySignals(true);
}

function applySignals(force) {
  const t = G.time || 0, blink = (t * 2.2) % 1 < 0.55;
  let lensDirty = false, pedDirty = false;
  for (const n of NODES) {
    const st = signalState(n, t);
    const flashing = st.pedNS === 'flash' || st.pedEW === 'flash' || st.scramble === 'flash';
    if (st === n._st && !force && !(flashing && blink !== n._blink)) continue;
    const changed = st !== n._st || force;
    n._st = st; n._blink = blink; info.states[n.id] = st;
    if (changed) {
      for (const h of n._vh) {
        const s = st[h.axis], on = s === 'G' ? 0 : s === 'Y' ? 1 : 2;
        for (let k = 0; k < 3; k++) lensMesh.setColorAt(h.i0 + k, k === on ? LENS_ON[k] : LENS_OFF[k]);
      }
      lensDirty = true;
    }
    for (const p of n._ph) {
      const s = st[p.key];
      pedUp.setColorAt(p.i, s === 'stop' ? PED_RED : PED_OFF);
      pedDown.setColorAt(p.i, s === 'walk' || (s === 'flash' && blink) ? PED_GRN : PED_OFF);
    }
    pedDirty = true;
  }
  if (lensDirty) lensMesh.instanceColor.needsUpdate = true;
  if (pedDirty) { pedUp.instanceColor.needsUpdate = true; pedDown.instanceColor.needsUpdate = true; }
}

export function update(dt) {
  if (!built) return;
  const night = clamp(G.env?.night ?? 1, 0, 1), rain = clamp(G.env?.rain ?? 0, 0, 1);
  if (Math.abs(night - lastNight) > 0.003 || Math.abs(rain - lastRain) > 0.01) {
    lastNight = night; lastRain = rain;
    M.glow.color.setScalar(0.35 + 4.2 * night);
    M.pool.color.setScalar(0.85 * night);
    M.cone.color.setScalar((0.009 + 0.016 * rain) * night);
    M.atlas.color.setScalar(0.9 + 0.8 * night);
    M.sign.emissiveIntensity = 0.06 + 0.3 * night;
    U.glow.value = 0.9 * night;
    for (const m of meshes) if (m.material === M.pool || m.material === M.cone) m.visible = night > 0.02;
  }
  applySignals(false);
  // round 3.1: small-prop cells wholly beyond the dither fade are not drawn at all (nothing in them would show)
  const cam = G.camera ? G.camera.position : null;
  if (cam) for (let i = 0; i < smallCells.length; i++) {
    const c = smallCells[i], dx = Math.max(c.x0 - cam.x, 0, cam.x - c.x1), dz = Math.max(c.z0 - cam.z, 0, cam.z - c.z1);
    c.m.visible = dx * dx + dz * dz < (SMALL_FADE1 + 2) * (SMALL_FADE1 + 2);
  }
}
