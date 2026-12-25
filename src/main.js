// main.js — boot, main loop, module orchestration, debug/test API. Owned by the lead; modules do not edit this.
// PROGRESS NOTES (round 3.1, pfr — frame loop only): done: 60 fps cap with timestamp pacing (G.quality.fpsCap: 60 default,
//   30 = battery, 0 = uncapped; ?fps=30|60|0), simulation on real elapsed time, nothing at all while the page is hidden,
//   title at 30 fps, pause at 10 fps (input + HUD still every frame), G.paceMs for env.js's resolution governor.
import * as THREE from 'three';
import { G, LAYER } from './core/g.js';
import { createInput } from './core/input.js';
import * as layout from './world/layout.js';
import * as env from './render/env.js';
import * as ground from './world/ground.js';
import * as buildings from './world/buildings.js';
import * as landmarks from './world/landmarks.js';
import * as props from './world/props.js';
import * as signs from './world/signs.js';
import * as vehicles from './entities/vehicles.js';
import * as peds from './entities/peds.js';
import * as traffic from './entities/traffic.js';
import * as player from './entities/player.js';
import * as police from './game/police.js';
import * as missions from './game/missions.js';
import * as audio from './game/audio.js';
import * as hud from './game/hud.js';
import * as rooms from './world/rooms.js';
import * as interiors_a from './world/interiors_a.js';
import * as interiors_b from './world/interiors_b.js';
import * as activities from './game/activities.js';
import * as venues from './game/venues.js';
import * as photo from './render/photo.js';
import * as combat from './game/combat.js';
import * as tower from './world/tower.js';
import * as interiors_c from './world/interiors_c.js';
import * as interiors_d from './world/interiors_d.js';
import * as interiors_t from './world/interiors_t.js';

const MODS = { env, ground, buildings, rooms, landmarks, tower, props, signs, vehicles, peds, combat, interiors_a, interiors_b, interiors_c, interiors_d, interiors_t, traffic, player, police, missions, activities, venues, photo, audio, hud };
const INIT_ORDER = ['env', 'ground', 'buildings', 'rooms', 'landmarks', 'tower', 'props', 'signs', 'vehicles', 'peds', 'combat', 'interiors_a', 'interiors_b', 'interiors_c', 'interiors_d', 'interiors_t', 'traffic', 'player', 'police', 'missions', 'activities', 'venues', 'photo', 'audio', 'hud'];
const WORLD = ['env', 'ground', 'buildings', 'rooms', 'interiors_a', 'interiors_b', 'interiors_c', 'interiors_d', 'interiors_t', 'landmarks', 'tower', 'props', 'signs'];
const PLAY = [...WORLD, 'player', 'combat', 'traffic', 'peds', 'police', 'vehicles', 'missions', 'activities', 'venues', 'photo'];
const TITLE = [...WORLD, 'traffic', 'peds', 'vehicles'];
const errCount = {};
G.errors = [];

function guard(name, fn, ...args) {
  if ((errCount[name] || 0) > 8) return;
  try { return fn(...args); } catch (e) {
    errCount[name] = (errCount[name] || 0) + 1;
    G.errors.push(name + ': ' + (e && e.stack || e));
    console.error('[' + name + ']', e);
  }
}
const up = (name, dt) => { const m = MODS[name]; if (m && m.update) guard(name + '.update', m.update, dt); };

function resize() {
  const w = G.canvas.clientWidth || innerWidth, h = G.canvas.clientHeight || innerHeight;
  G.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, G.quality.level === 'low' ? 1 : 1.5));
  G.renderer.setSize(w, h, false);
  G.camera.aspect = w / h; G.camera.updateProjectionMatrix();
  if (env.resize) guard('env.resize', env.resize, w, h);
}

let titleAng = 0.6;
function titleCamera(dt) {
  // A slow turn above the middle of the scramble, looking out across the crossing and down the avenues.
  titleAng += dt * 0.045;
  const c = G.camera, s = Math.sin(titleAng), k = Math.cos(titleAng);
  c.position.set(s * 6.5, 8.5 + Math.sin(titleAng * 0.6) * 2.2, k * 6.5);
  c.lookAt(-s * 34, 6.5, -k * 34);
}

/** One simulation + render step (draw = false: input, audio and HUD only — the paused scene is not redrawn). */
function tick(dt, draw = true) {
  G.input.update();
  G.rawDt = dt;
  if (G.mode === 'pause') { G.dt = 0; }
  else {
    G.dt = dt * G.timeScale; G.time += G.dt; G.frame++;
    for (const n of (G.mode === 'play' ? PLAY : TITLE)) up(n, G.dt);
    if (G.mode === 'play') {
      guard('player.updateCamera', player.updateCamera, G.dt);
      if (G.cameraOverride) guard('cameraOverride', G.cameraOverride, dt);
    } else titleCamera(dt);
  }
  if (G.debugView) { const v = G.debugView; G.camera.position.set(v[0], v[1], v[2]); G.camera.lookAt(v[3], v[4], v[5]); }
  up('audio', dt); up('hud', dt);
  if (draw) guard('env.render', env.render);
  G.input.endFrame();
}

// ───── frame pacing (round 3.1) ─────
// A 120 Hz screen fires requestAnimationFrame 120 times a second; the game draws at most G.quality.fpsCap (60) of them,
// chosen by timestamp (no setTimeout, no drift: the phase is carried over, a frame up to PACE_SLACK early still counts,
// so a 60 Hz screen never drops one). The simulation always gets the real time since the last tick. Hidden page: no
// work at all. Title (a slow camera turn behind the menu): 30 fps. Pause (a still scene under the menu): input, audio
// and HUD run at the cap so menus stay responsive, the scene is redrawn at 10 fps (at once after a resize).
const PACE_SLACK = 2.0;
let last = 0, lastPace = 0, lastDraw = 0, drawW = 0, drawH = 0;
function frameCap() {
  const c = +G.quality.fpsCap;
  const cap = c > 0 ? c : 0;
  if (G.mode === 'title') return cap ? Math.min(cap, 30) : 30;
  return cap;
}
function loop(ts) {
  requestAnimationFrame(loop);
  if (document.hidden) { last = 0; return; }
  const cap = frameCap(), iv = cap ? 1000 / cap : 0;
  G.paceMs = iv;
  if (iv && last) {
    const el = ts - lastPace;
    if (el < iv - PACE_SLACK) return;
    lastPace = el >= iv && el < iv * 2 ? ts - (el - iv) : ts;   // keep the phase; resync after a long gap
  } else lastPace = ts;
  const dt = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts;
  let draw = true;
  if (G.mode === 'pause') {
    const cv = G.canvas, resized = cv.width !== drawW || cv.height !== drawH;
    draw = resized || ts - lastDraw >= 100 - PACE_SLACK;
  }
  if (draw) { lastDraw = ts; drawW = G.canvas.width; drawH = G.canvas.height; }
  tick(dt, draw);
}

async function boot() {
  G.smoke = /[?&]smoke/.test(location.search);
  G.canvas = document.getElementById('game'); G.ui = document.getElementById('ui');
  G.renderer = new THREE.WebGLRenderer({ canvas: G.canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: G.smoke });
  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.25, 1600);
  G.camera.layers.enable(LAYER.GROUND); G.camera.layers.enable(LAYER.FX);
  G.camera.position.set(30, 14, 34); G.camera.lookAt(0, 6, 0);
  G.scene.add(G.camera);
  G.input = createInput(G.canvas);
  layout.initLayout();
  for (const n of INIT_ORDER) {
    const m = MODS[n];
    try { if (m.init) await m.init(); } catch (e) { G.errors.push(n + '.init: ' + (e && e.stack || e)); console.error('[' + n + '.init]', e); }
  }
  { const f = /[?&]fps=(\d+)/.exec(location.search); if (f) G.quality.fpsCap = +f[1]; else if (G.quality.fpsCap === undefined) G.quality.fpsCap = 60; }
  addEventListener('resize', resize); resize();
  const ld = document.getElementById('loading'); if (ld) ld.remove();
  G.ready = true; G.emit('ready');
  if (!G.smoke) requestAnimationFrame(loop);
}

// ───────────── public control + debug API (window.TOKYO === G) ─────────────
/** Leave the title screen and start playing. Called by hud.js from a click (so audio may start). */
G.startGame = () => { if (G.mode === 'play') return; G.mode = 'play'; guard('audio.resume', audio.resume); G.emit('start'); };
G.setPaused = p => { if (G.mode === 'title') return; G.mode = p ? 'pause' : 'play'; if (p) G.input.unlock(); G.emit('pause', p); };
/** Run n fixed steps synchronously (tests / hidden tabs where requestAnimationFrame stalls). */
G.step = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) tick(dt); return G.frame; };
/** Lock the camera: G.view(px,py,pz, tx,ty,tz). G.view() releases it. */
G.view = (...a) => { G.debugView = a.length === 6 ? a : null; };
G.shot = () => { guard('env.render', env.render); return G.canvas.toDataURL('image/jpeg', 0.85); };
G.stats = () => { const i = G.renderer.info; return { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, vehicles: G.vehicles.length, peds: G.peds.length, errors: G.errors.length }; };
G.layout = layout; G.mods = MODS; G.THREE = THREE;
window.TOKYO = G;
boot();
