// g.js — the one shared game context. Every module imports { G } and reads/writes the fields documented in docs/ARCH.md.
import * as THREE from 'three';

/** Camera layers. Ground (roads/sidewalks/water) = GROUND so the wet-road mirror pass can skip it; FX = things that must not be mirrored. */
export const LAYER = { DEFAULT: 0, GROUND: 1, FX: 2 };

const handlers = new Map();
export const G = {
  renderer: null, scene: null, camera: null, canvas: null, ui: null,
  time: 0, dt: 0, frame: 0, timeScale: 1,
  mode: 'title',            // 'title' | 'play' | 'pause'
  ready: false, smoke: false,
  clock: { hour: 19.7 },    // time of day, 0..24 (env.js advances it)
  env: { night: 1, rain: 0.7, wet: 0.9, sunDir: new THREE.Vector3(0.3, 0.8, 0.5), fogColor: new THREE.Color(0x0a0c14) },
  input: null,
  player: null,             // see player.js
  vehicles: [],             // every live Vehicle (see vehicles.js)
  peds: [],                 // every live pedestrian (see peds.js)
  world: { train: null },   // landmarks.js: train = {x, z, speed, active}
  heat: 0,                  // police attention 0..5 (police.js owns it)
  money: 800,
  radio: { station: 0, name: '' },
  quality: { level: 'high', reflections: true, shadows: true, bloom: true, density: 1 },
  debugView: null,
  // ── v2 (see docs/ARCH2.md) ──
  combat: { owner: null, weapon: 'fists', phase: 'idle', t: 0, style: 'punch', armed: false, combo: 0 }, // round 3: written only by combat.js (ARCH3)
  fx: { speed: 0, boost: 0 },  // vehicles.js writes for the player's vehicle: speed 0..1 (1 ≈ 250 km/h), boost 0..1 while nitro burns
  modal: null,                 // string id while a venue screen / mini-game / photo mode owns the keyboard (player stands still, hud does not pause)
  cameraOverride: null,        // function(rawDt): positions G.camera after player.updateCamera (photo mode, rides, mini-games)
  blipSources: [],             // functions returning [{x, z, type, label, glyph?, color?}] drawn on the minimap and full map by hud.js
  sandbox: false,              // true when started as FREE ROAM from the title screen
  /** Subscribe to a game event. */
  on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
  /** Emit a game event (handlers are isolated: one throwing does not stop the others). */
  emit(name, data) {
    const hs = handlers.get(name); if (!hs) return;
    for (const h of hs) { try { h(data); } catch (e) { console.error('[event ' + name + ']', e); } }
  },
  /** Add (or subtract) money and tell the HUD. */
  addMoney(amount, reason = '') { G.money = Math.max(0, Math.round(G.money + amount)); G.emit('cash', { amount, reason, total: G.money }); },
  /** Small persistent store (localStorage when the page allows it, memory otherwise — the artifact frame blocks storage). */
  store: (() => {
    const mem = new Map();
    return {
      get(k, d = null) { try { const v = localStorage.getItem('yako2:' + k); if (v !== null) return JSON.parse(v); } catch (_) { /* blocked */ } return mem.has(k) ? mem.get(k) : d; },
      set(k, v) { mem.set(k, v); try { localStorage.setItem('yako2:' + k, JSON.stringify(v)); } catch (_) { /* blocked */ } },
    };
  })(),
  /** Short on-screen message. */
  toast(text, sub = '', ms = 3500) { G.emit('toast', { text, sub, ms }); },
};
