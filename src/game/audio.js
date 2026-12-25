// audio.js — every sound in YAKŌ, synthesised live with WebAudio (no audio files).
//
// Graph:  sources → buses {amb, city, veh, sfx, music, ui} → mix (pause / hidden-tab / first-sound fade) → compressor
//         → master (≤ 0.8 × volume) → limiter (−6 dB, ratio 20) → trim (undoes the limiter's automatic make-up gain) → speakers.
// Measured in headless Chrome (round 4): every state peaks well under −3 dBFS and stays under −14 dB RMS.
// The AudioContext is created lazily in resume() (first click / key). Before that every export is a silent no-op,
// and no export ever throws. The listener is the camera: stereo pan + distance gain are computed here per voice.
//
// Exports: init, update, resume, sfx, nextStation, setVolume, setMuted, stats, roomTone, tuneClock, playTune, stopTune (round 3).
// v2: outdoor layers (amb + city buses) pass through a "glass" low-pass (B.outF/B.outG) that closes inside rooms; a room
// bus (B.room) carries the per-kind room tone + in-room music (own scheduler) and feeds a shared convolver reverb.
// Events listened to (v1): crash horn enterVehicle exitVehicle pedHit cash mission heat busted wasted train.
// Events listened to (v2): room door boost heli activity challenge ui venue photo.
//
// PROGRESS NOTES (round 3) — done: weapon swings by weight ('attack'), impacts by target ('hit': body / car panel clang +
//   parked-car alarm / glass tick / training dummy), shuriken zip (+ optional 'shuriken' {x,z,stuck} event for a miss),
//   NPC grunt + fall ('pedhit' / 'peddown' / 'peddead'), crowd gasp + running feet ('crime'), jump push / apex wind /
//   landing by height / car-roof clonk (polled from G.player.airborne + pos.y, no event needed), weapon-draw sounds
//   (polled from G.combat.weapon), ten new room tones (+ music in karaoke, pharmacy, electronics, cat café), tower lobby /
//   main deck / top deck tones, lift ride ('venue' {type:'lift'}), karaoke: exports playTune / stopTune / tuneClock (doc at
//   the bottom; venues.js uses playTune('karaoke', chart) + tuneClock('karaoke') seconds). Car alarm follows vehicles.js'
//   'alarm' {vehicle, on} event (own fallback from 'hit' while that event never came).
//   Unknown room kinds fall back to ROOMK.other. stats().r3 counts every new sound for tests.
//   In progress: nothing. Not started: —
import { G } from '../core/g.js';
import { clamp, smoothstep, rng } from '../core/util.js';
import { nearestNode, signalState, RAIL, roomAt } from '../world/layout.js';
import * as props from '../world/props.js';

// ───────────────────────── state ─────────────────────────
let ctx = null, broken = false, booted = false, hidden = false;
let master = null, comp = null, mix = null, lim = null, trim = null;
const B = {};                 // buses
const NB = {};                // shared noise buffers
let volume = 0.8, muted = false;
let live = 0;                 // one-shot sources currently scheduled/playing
const cam = { x: 0, z: 0, rx: 1, rz: 0 };
const mf = n => 440 * Math.pow(2, (n - 69) / 12);
const rnd = (a, b) => a + (b - a) * Math.random();

const STATIONS = ['Radio Off', 'シティFM 88.8', '深夜便', 'AKARI TECHNO', 'ミッドナイト・ジャズ'];
let stationIdx = 1, radioChosen = false, rt = null, radioTimer = 0;

// ───────────────────────── tiny node helpers ─────────────────────────
const gn = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g; };
const flt = (type, f, q = 0.707) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
const osc = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
const pan = (p = 0) => { const s = ctx.createStereoPanner(); s.pan.value = p; return s; };
function nsrc(kind = 'white', loop = true) {
  const s = ctx.createBufferSource(); s.buffer = NB[kind]; s.loop = loop; return s;
}
function chain(...n) { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; }
/** Smoothly move an AudioParam to v (skips redundant automation events). */
function to(p, v, tc = 0.05) {
  if (!(v === v)) return; // NaN guard
  if (p.__v !== undefined && Math.abs(p.__v - v) <= Math.abs(v) * 0.002 + 1e-5) return;
  p.__v = v; p.setTargetAtTime(v, ctx.currentTime, tc);
}
/** Linear ramp from wherever the param is now to v over secs (cancels pending automation). */
function rampTo(p, v, secs) {
  const t = ctx.currentTime;
  p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(v, t + secs); p.__v = v;
}
/** One-shot cleanup: when every source in srcs has ended, disconnect every node. */
function done(srcs, nodes) {
  let n = srcs.length; live += n;
  const fin = () => { live--; if (--n === 0) for (const x of nodes) { try { x.disconnect(); } catch (_) { /* */ } } };
  for (const s of srcs) s.onended = fin;
}
/** Attack/hold/exponential release envelope; returns the end time. */
function env(gp, t, peak, a, hold, rel) {
  peak = Math.max(peak, 0.00011);
  gp.setValueAtTime(0.0001, t); gp.linearRampToValueAtTime(peak, t + a);
  if (hold > 0) gp.setValueAtTime(peak, t + a + hold);
  gp.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
  return t + a + hold + rel;
}
/** A sine/saw/... note with envelope. o: {type,g,a,hold,f2,glide,lp,q,dest,detune} */
function tone(t, f, rel, o = {}) {
  const dest = o.dest || B.sfx;
  const s = osc(o.type || 'sine', f); s.frequency.setValueAtTime(f, t);
  if (o.detune) s.detune.value = o.detune;
  if (o.f2) s.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2), t + (o.glide ?? rel));
  const g = gn(0); const end = env(g.gain, t, o.g ?? 0.1, o.a ?? 0.004, o.hold ?? 0, rel);
  const nodes = [s, g]; let last = s;
  if (o.lp) { const f_ = flt('lowpass', o.lp, o.q ?? 0.7); last.connect(f_); last = f_; nodes.push(f_); }
  last.connect(g); g.connect(dest);
  s.start(t); s.stop(end + 0.03); done([s], nodes);
  return g;
}
/** A filtered noise burst. o: {kind,ft,f,f2,q,g,a,hold,dest} */
function burst(t, rel, o = {}) {
  const dest = o.dest || B.sfx;
  const s = nsrc(o.kind || 'white', false);
  const fl = flt(o.ft || 'bandpass', o.f || 1000, o.q ?? 0.8);
  fl.frequency.setValueAtTime(o.f || 1000, t);
  if (o.f2) fl.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t + (o.glide ?? rel));
  const g = gn(0); const end = env(g.gain, t, o.g ?? 0.1, o.a ?? 0.002, o.hold ?? 0, rel);
  chain(s, fl, g, dest);
  const off = Math.random() * 1.5;
  s.start(t, off); s.stop(end + 0.03); done([s], [s, fl, g]);
  return g;
}
/** Panned + distance-attenuated destination for one-shots in the world. Returns {node, g} or null if inaudible. */
function spatial(x, z, ref = 8, maxD = 160, bus = B.sfx) {
  const sp = place(x, z, ref, maxD);
  if (sp.g < 0.003) return null;
  const g = gn(sp.g), p = pan(sp.pan); chain(g, p, bus);
  // these persist only while sources feed them; release with a timer
  setTimeout(() => { try { g.disconnect(); p.disconnect(); } catch (_) { /* */ } }, 4000);
  return g;
}
const _pl = { g: 0, pan: 0, d: 0 };
/** Distance gain + stereo pan of a world point relative to the camera (allocation-free, shared result). */
function place(x, z, ref = 8, maxD = 160) {
  const dx = x - cam.x, dz = z - cam.z, d = Math.sqrt(dx * dx + dz * dz);
  _pl.d = d;
  _pl.g = (ref / Math.max(ref, d)) * (1 - smoothstep(maxD * 0.6, maxD, d));
  _pl.pan = d < 0.5 ? 0 : clamp((dx * cam.rx + dz * cam.rz) / d, -1, 1) * 0.8 * Math.min(1, d / 4);
  return _pl;
}

// ───────────────────────── noise buffers ─────────────────────────
function makeBuffers() {
  const sr = ctx.sampleRate, n = Math.floor(sr * 2);
  const mk = fill => { const b = ctx.createBuffer(1, n, sr); fill(b.getChannelData(0)); return b; };
  NB.white = mk(d => { for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; });
  NB.pink = mk(d => {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
  });
  NB.brown = mk(d => { let l = 0; for (let i = 0; i < n; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } });
  // vinyl: faint hiss, dust ticks, the odd pop
  NB.vinyl = mk(d => {
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.012;
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      if (r < 0.0009) { const a = (Math.random() * 2 - 1) * rnd(0.15, 0.5), L = 6 + (Math.random() * 30 | 0); for (let k = 0; k < L && i + k < n; k++) d[i + k] += a * Math.exp(-k / (L * 0.3)) * (k % 2 ? -1 : 1); }
      else if (r < 0.00095) { const a = rnd(0.5, 0.8) * (Math.random() < 0.5 ? -1 : 1); for (let k = 0; k < 120 && i + k < n; k++) d[i + k] += a * Math.exp(-k / 25); }
    }
  });
}

// ───────────────────────── persistent voices (built once) ─────────────────────────
const P = {};
function loopNoise(kind, ...nodes) { const s = nsrc(kind, true); chain(s, ...nodes); s.start(0, Math.random() * 1.9); return s; }
function buildPersistent() {
  // ambience: low city hum, distant traffic wash, a thin high air band
  P.humG = gn(0); loopNoise('brown', flt('lowpass', 150, 0.7), P.humG, B.amb);
  P.trafG = gn(0); P.trafF = flt('bandpass', 380, 0.45); loopNoise('pink', P.trafF, P.trafG, B.amb);
  P.airG = gn(0); loopNoise('pink', flt('bandpass', 2400, 0.4), P.airG, B.amb);
  P.mains = osc('sine', 100); P.mainsG = gn(0); chain(P.mains, flt('lowpass', 300), P.mainsG, B.amb); P.mains.start();
  // rain hiss
  P.rainF = flt('lowpass', 7000, 0.5); P.rainG = gn(0); loopNoise('white', flt('highpass', 700, 0.6), P.rainF, P.rainG, B.amb);
  P.rainLowG = gn(0); loopNoise('pink', flt('lowpass', 500), P.rainLowG, B.amb);
  // driving: road roar, wind, tyre squeal, horn
  P.roadF = flt('lowpass', 300, 0.8); P.roadG = gn(0); loopNoise('brown', P.roadF, P.roadG, B.veh);
  P.hissG = gn(0); P.hissF = flt('bandpass', 3000, 0.5); loopNoise('white', P.hissF, P.hissG, B.veh);
  P.windF = flt('bandpass', 900, 0.6); P.windG = gn(0); loopNoise('pink', P.windF, P.windG, B.veh);
  P.rushF = flt('bandpass', 2000, 0.5); P.rushG = gn(0); loopNoise('pink', flt('highpass', 600, 0.5), P.rushF, P.rushG, B.veh);
  P.sqF = flt('bandpass', 1250, 9); P.sqG = gn(0); loopNoise('white', P.sqF, P.sqG, B.veh);
  P.sqO = osc('triangle', 1100); P.sqOG = gn(0); chain(P.sqO, P.sqOG, P.sqG); P.sqO.start(); P.sqOG.gain.value = 0.35;
  P.sqLfo = osc('sine', 7); const sl = gn(60); chain(P.sqLfo, sl); sl.connect(P.sqO.frequency); sl.connect(P.sqF.frequency); P.sqLfo.start();
  P.hornG = gn(0); P.hornF = flt('lowpass', 2400, 1.2);
  P.hornA = osc('square', 410); P.hornB = osc('square', 512);
  const hb = flt('peaking', 900, 1.5); hb.gain.value = 6;
  P.hornA.connect(P.hornF); P.hornB.connect(P.hornF); chain(P.hornF, hb, P.hornG, B.veh); P.hornA.start(); P.hornB.start();
  // train rumble (gain/pan set per frame)
  P.trainG = gn(0); P.trainP = pan(0); P.trainF = flt('lowpass', 160, 0.8);
  loopNoise('brown', P.trainF, P.trainG, P.trainP, B.city);
  P.trainHumO = osc('sawtooth', 48); P.trainHumG = gn(0.25); chain(P.trainHumO, flt('lowpass', 220), P.trainHumG, P.trainG); P.trainHumO.start();
  // pass-by voices (other traffic) ×4
  P.pass = [];
  for (let i = 0; i < 4; i++) {
    const g = gn(0), p = pan(0), nf = flt('bandpass', 600, 0.9), of = flt('lowpass', 420, 1.5);
    const o = osc('sawtooth', 40), og = gn(0.5);
    loopNoise('pink', nf, g); chain(o, og, of, g); chain(g, p, B.city); o.start();
    P.pass.push({ g, p, nf, of, o, v: null, gT: 0 });
  }
  // police sirens ×2
  P.sir = [];
  for (let i = 0; i < 2; i++) {
    const a = osc('square', 600), b = osc('sawtooth', 603), f = flt('lowpass', 3000, 0.8), g = gn(0), p = pan(0);
    const bg = gn(0.6); a.connect(f); chain(b, bg, f); chain(f, g, p, B.city); a.start(); b.start();
    P.sir.push({ a, b, f, g, p, v: null, ph: Math.random() * 4 });
  }
}

// ───────────────────────── boot ─────────────────────────
function boot() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { broken = true; return; }
  ctx = new AC({ latencyHint: 'interactive' });
  master = gn(muted ? 0 : 0.8 * volume);
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.25;
  // safety limiter: threshold −6 dB, hard ratio. WebAudio adds automatic make-up gain (≈ +3.4 dB for these
  // settings), which the trim takes back off, so the limiter changes nothing below threshold and the output
  // can never go much past −5 dBFS.
  lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
  trim = gn(0.68);
  mix = gn(0);
  chain(mix, comp, master, lim, trim, ctx.destination);
  // first sound: fade in over a second instead of snapping on
  mix.gain.setValueAtTime(0, ctx.currentTime); mix.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.0); mix.gain.__v = 1;
  // outdoor "through the glass" filter: amb + city go through it; it closes when the player is inside a room
  B.outF = flt('lowpass', 20000, 0.5); B.outG = gn(1); chain(B.outF, B.outG, mix);
  for (const k of ['amb', 'city', 'veh', 'sfx', 'music', 'ui']) { B[k] = gn(k === 'amb' ? 1 : 0); B[k].connect(k === 'amb' || k === 'city' ? B.outF : mix); }
  B.room = gn(1); B.room.connect(mix);
  B.ui.gain.value = 1;
  // music chain: station buses → musicIn → muffle LP → duck → music bus
  B.musicIn = gn(1); B.muffle = flt('lowpass', 18000, 0.6); B.duck = gn(1);
  chain(B.musicIn, B.muffle, B.duck, B.music);
  makeBuffers();
  buildPersistent();
  booted = true;
}

// ───────────────────────── engine ─────────────────────────
// idle/top = firing frequency (Hz) at rpm 0 / 1. sub/h2 = partial gains. drive = waveshaper amount.
// clat = diesel/kei clatter. lp0/lp1 = low-pass at no load / full load. g = loudness.
const ENG = {
  kei:      { idle: 30, top: 150, w: 'sawtooth', sub: 0.25, h2: 0.55, h2w: 'square', drive: 3.5, clat: 0.25, lp0: 900, lp1: 3600, g: 0.8, hz: [460, 590] },
  sedan:    { idle: 26, top: 125, w: 'sawtooth', sub: 0.4, h2: 0.3, h2w: 'sawtooth', drive: 2, clat: 0.05, lp0: 650, lp1: 2600, g: 0.9, hz: [410, 512] },
  taxi:     { idle: 24, top: 108, w: 'triangle', sub: 0.5, h2: 0.25, h2w: 'sine', drive: 1.3, clat: 0, lp0: 520, lp1: 1700, g: 0.85, hz: [400, 500] },
  sport:    { idle: 31, top: 200, w: 'sawtooth', sub: 0.6, h2: 0.45, h2w: 'sawtooth', drive: 5, clat: 0.05, lp0: 800, lp1: 4800, g: 1.0, pops: 1, hz: [440, 554] },
  supercar: { idle: 36, top: 240, w: 'sawtooth', sub: 0.5, h2: 0.6, h2w: 'sawtooth', drive: 4.5, clat: 0, lp0: 1000, lp1: 6000, g: 1.0, pops: 1, hz: [470, 590] },
  van:      { idle: 22, top: 96, w: 'sawtooth', sub: 0.55, h2: 0.25, h2w: 'square', drive: 2.4, clat: 0.6, lp0: 480, lp1: 1900, g: 0.9, hz: [360, 450] },
  keitruck: { idle: 28, top: 135, w: 'square', sub: 0.3, h2: 0.4, h2w: 'square', drive: 3, clat: 0.5, lp0: 750, lp1: 2800, g: 0.8, hz: [480, 600] },
  police:   { idle: 27, top: 150, w: 'sawtooth', sub: 0.45, h2: 0.35, h2w: 'sawtooth', drive: 2.8, clat: 0.03, lp0: 700, lp1: 3200, g: 0.95, hz: [420, 525] },
  bus:      { idle: 15, top: 62, w: 'sawtooth', sub: 0.7, h2: 0.3, h2w: 'square', drive: 2.2, clat: 0.8, lp0: 380, lp1: 1300, g: 1.0, hz: [300, 375] },
  // v2 — pops = lift-off crackle strength, quick = fast-revving (snappier pitch, blip on downshift), cap = low-pass ceiling
  hatch:    { idle: 30, top: 178, w: 'sawtooth', sub: 0.35, h2: 0.55, h2w: 'square', drive: 4.2, clat: 0.08, lp0: 800, lp1: 4200, cap: 3300, g: 0.92, pops: 0.6, hz: [430, 540] },
  suv:      { idle: 21, top: 108, w: 'sawtooth', sub: 0.75, h2: 0.25, h2w: 'sawtooth', drive: 2.2, clat: 0.12, lp0: 500, lp1: 2000, g: 0.95, hz: [370, 466] },
  bike:     { idle: 40, top: 400, w: 'sawtooth', sub: 0.18, h2: 0.5, h2w: 'sawtooth', drive: 3.6, clat: 0.04, lp0: 1000, lp1: 5200, cap: 3800, g: 0.8, pops: 0.8, quick: 1, hz: [560, 700] },
  pbike:    { idle: 36, top: 340, w: 'sawtooth', sub: 0.25, h2: 0.45, h2w: 'sawtooth', drive: 3.2, clat: 0.04, lp0: 900, lp1: 4600, cap: 3500, g: 0.8, pops: 0.4, quick: 1, hz: [520, 650] },
  scooter:  { idle: 19, top: 140, w: 'square', sub: 0.55, h2: 0.4, h2w: 'square', drive: 3.4, clat: 0.4, lp0: 850, lp1: 3000, g: 0.6, quick: 1, hz: [640, 800] },
};
function shaperCurve(k) {
  const n = 1024, c = new Float32Array(n), norm = Math.tanh(k);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
  return c;
}
let eng = null;       // {v, type, pr, nodes, oA, oB, oC, am, out, ...}
let engFake = { gear: 1, rpm: 0 };
function engineStart(v) {
  const pr = ENG[v.type] || ENG.sedan, t = ctx.currentTime;
  const e = { v, type: v.type, pr, srcs: [], popT: 0, lastThr: 0, lastGear: v.gear ?? 1, blipT: 0 };
  e.oA = osc(pr.w, pr.idle); e.oB = osc('square', pr.idle * 0.5); e.oC = osc(pr.h2w, pr.idle * 2); e.oC.detune.value = 7;
  e.gA = gn(0.5); e.gB = gn(pr.sub * 0.5); e.gC = gn(pr.h2 * 0.4);
  e.sum = gn(1);
  e.shaper = ctx.createWaveShaper(); e.shaper.curve = shaperCurve(pr.drive * 0.6); e.shaper.oversample = '2x';
  e.lp = flt('lowpass', pr.lp0, 0.8); e.lp2 = flt('lowpass', pr.lp0 * 1.4, 0.6); e.hp = flt('highpass', 32, 0.7);
  e.out = gn(0);
  chain(e.oA, e.gA, e.sum); chain(e.oB, e.gB, e.sum); chain(e.oC, e.gC, e.sum);
  chain(e.sum, e.shaper, e.lp, e.lp2, e.hp, e.out, B.veh);
  // uneven combustion: slow random pitch drift (low-passed brown noise) + a faint 4–6 Hz lope, in cents
  e.wN = nsrc('brown', true); e.wF = flt('lowpass', 9, 0.7); e.wG = gn(260);
  e.wL = osc('sine', rnd(4, 6)); e.wLG = gn(6);
  chain(e.wN, e.wF, e.wG); chain(e.wL, e.wLG);
  for (const o of [e.oA, e.oB, e.oC]) { e.wG.connect(o.detune); e.wLG.connect(o.detune); }
  // clatter: noise band amplitude-modulated at the firing rate
  e.cN = nsrc('white', true); e.cF = flt('bandpass', 1800, 1.4); e.cG = gn(0); e.cAm = osc('square', pr.idle); e.cAmG = gn(0);
  chain(e.cN, e.cF, e.cG, e.out); chain(e.cAm, e.cAmG); e.cAmG.connect(e.cG.gain);
  // intake / induction roar with load
  e.iN = nsrc('pink', true); e.iF = flt('bandpass', 400, 1.2); e.iG = gn(0); chain(e.iN, e.iF, e.iG, e.out);
  e.srcs = [e.oA, e.oB, e.oC, e.cN, e.cAm, e.iN, e.wN, e.wL];
  for (const s of e.srcs) s.start(t, s.buffer ? Math.random() : 0);
  e.out.gain.setValueAtTime(0, t); e.out.gain.linearRampToValueAtTime(0.0001, t + 0.01);
  e.nodes = [e.oA, e.oB, e.oC, e.gA, e.gB, e.gC, e.sum, e.shaper, e.lp, e.hp, e.out, e.cN, e.cF, e.cG, e.cAm, e.cAmG, e.iN, e.iF, e.iG, e.lp2, e.wN, e.wF, e.wG, e.wL, e.wLG];
  // starter crank + catch
  if (!v.dead) {
    tone(t, 70, 0.25, { type: 'sawtooth', g: 0.05, lp: 500, f2: 110, glide: 0.25, dest: B.veh });
    burst(t, 0.3, { kind: 'brown', ft: 'lowpass', f: 400, g: 0.08, dest: B.veh });
  }
  eng = e;
}
function engineStop(fade = 0.5) {
  if (!eng) return;
  const e = eng, t = ctx.currentTime; eng = null;
  try {
    e.out.gain.cancelScheduledValues(t); e.out.gain.setValueAtTime(e.out.gain.value, t);
    e.out.gain.linearRampToValueAtTime(0, t + fade);
    for (const s of e.srcs) s.stop(t + fade + 0.05);
  } catch (_) { /* */ }
  setTimeout(() => { for (const n of e.nodes) { try { n.disconnect(); } catch (_) { /* */ } } }, (fade + 0.3) * 1000);
}
function engineUpdate(v, dt) {
  const e = eng, pr = e.pr, spd = Math.abs(v.speed || 0), maxS = (v.spec && v.spec.maxSpeed) || 40;
  const c = v.controls || {};
  let rpm = v.rpm;
  if (!(rpm >= 0 && rpm <= 1.2)) { // fake a 5-speed box from speed
    const r = spd / maxS, edges = [0, 0.16, 0.32, 0.5, 0.72, 1.01];
    let gIdx = 1; while (gIdx < 5 && r > edges[gIdx]) gIdx++;
    engFake.gear = gIdx;
    const lo = edges[gIdx - 1], hi = edges[gIdx];
    engFake.rpm = clamp(0.12 + 0.85 * (r - lo) / Math.max(0.01, hi - lo), 0, 1);
    rpm = spd < 0.5 ? (Math.abs(c.throttle || 0) > 0.1 ? 0.35 : 0.04) : engFake.rpm;
  }
  rpm = clamp(rpm, 0, 1.05);
  const thr = c.throttle || 0;
  const load = clamp(Math.abs(thr), 0, 1) * (v.braking && thr < 0 && spd > 1 && (v.gear ?? 1) > 0 ? 0 : 1);
  // quick engines: a short throttle blip on every downshift
  const gear = v.gear ?? 1;
  if (pr.quick && gear >= 1 && e.lastGear >= 1 && gear < e.lastGear) e.blipT = 0.16;
  e.lastGear = gear;
  if (e.blipT > 0) { e.blipT -= dt; rpm = Math.min(1.05, rpm + 0.2 * Math.max(0, e.blipT) / 0.16); }
  const f = pr.idle + (pr.top - pr.idle) * rpm, ptc = pr.quick ? 0.03 : 0.05;
  const dead = v.dead || (v.health !== undefined && v.health <= 0);
  to(e.oA.frequency, f, ptc); to(e.oB.frequency, f * 0.5, ptc); to(e.oC.frequency, f * 2, ptc);
  to(e.cAm.frequency, f, ptc); to(e.cF.frequency, Math.min(6000, 1200 + f * 8), 0.05);
  to(e.iF.frequency, 200 + f * 3.2, 0.05);
  const lpTop = Math.min(pr.lp1, pr.cap || 3000), lpf = pr.lp0 + (lpTop - pr.lp0) * (0.25 * rpm + 0.75 * load * (0.4 + 0.6 * rpm));
  to(e.lp.frequency, lpf, 0.04); to(e.lp2.frequency, Math.min(5000, lpf * 1.5), 0.04);
  const clat = pr.clat * (0.6 + 0.4 * load) * (1 - rpm * 0.5);
  to(e.cAmG.gain, clat * 0.06, 0.05); to(e.cG.gain, clat * 0.06, 0.05);
  to(e.iG.gain, load * (0.15 + 0.5 * rpm) * 0.35, 0.05);
  // distance from the camera (chase cam ~6 m: full; orbit/cinematic further: quieter)
  const sp = place(v.pos.x, v.pos.z, 9, 200);
  const base = dead ? 0 : 0.1 * pr.g * (0.5 + 0.5 * load) * (0.75 + 0.3 * rpm);
  to(e.out.gain, base * Math.max(0.25, sp.g), 0.04);
  // lift-off crackle for sporty engines
  if (pr.pops && !dead && e.lastThr > 0.6 && thr < 0.2 && rpm > 0.55) e.popT = 0.45 + 0.3 * rpm;
  e.lastThr = thr;
  if (e.popT > 0) {
    e.popT -= dt;
    const pk = pr.pops * Math.max(0.3, sp.g);
    if (Math.random() < dt * 17) burst(ctx.currentTime + Math.random() * 0.02, rnd(0.03, 0.07), { kind: 'white', ft: 'bandpass', f: rnd(600, 1400), q: 1.2, g: rnd(0.04, 0.1) * pk, dest: B.veh });
    if (Math.random() < dt * 3) { const t = ctx.currentTime + Math.random() * 0.02; burst(t, 0.09, { kind: 'brown', ft: 'lowpass', f: 700, g: 0.12 * pk, dest: B.veh }); }
  }
}

// ───────────────────────── driving surroundings: road, wind, squeal, horn ─────────────────────────
let windGust = 0;
function driveUpdate(v, active) {
  const spd = active ? Math.abs(v.speed || 0) : 0, wet = G.env.wet || 0;
  const sp = active ? place(v.pos.x, v.pos.z, 9, 200) : null, near = sp ? Math.max(0.3, sp.g) : 0;
  to(P.roadG.gain, active ? clamp(spd / 30, 0, 1) * 0.09 * near : 0, 0.08);
  to(P.roadF.frequency, 140 + spd * 9, 0.1);
  to(P.hissG.gain, active ? clamp(spd / 25, 0, 1) * (0.012 + 0.05 * wet) * near : 0, 0.1);
  to(P.hissF.frequency, 1800 + spd * 60, 0.1);
  const w = clamp(spd / 45, 0, 1), open = active && v.spec && v.spec.bike ? 1.5 : 1;
  to(P.windG.gain, active ? w * w * 0.06 * near * open : 0, 0.12);
  to(P.windF.frequency, Math.min(2600, 500 + spd * 28), 0.2);
  // v2: high-speed rush above ~90 km/h (G.fx.speed), gusting a little; louder on a bike (no cabin)
  const fs = active ? clamp((G.fx && G.fx.speed) || spd / 70, 0, 1) : 0, rush = smoothstep(0.32, 1, fs);
  windGust += ((Math.random() - 0.5) * 0.6 - windGust * 0.8) * Math.min(1, (active ? 1 : 0) * 0.05 + 0.02);
  to(P.rushG.gain, rush * rush * 0.045 * near * open * (1 + 0.25 * windGust), 0.15);
  to(P.rushF.frequency, 1300 + 2200 * fs, 0.25);
  nitroUpdate(v, active, near);
  const slip = active ? clamp(v.slip || 0, 0, 1) : 0;
  const sq = smoothstep(0.22, 0.75, slip) * clamp(spd / 6, 0, 1) * (1 - 0.6 * wet);
  to(P.sqG.gain, sq * 0.05 * near, 0.04);
  to(P.sqF.frequency, 1100 + 300 * slip, 0.08);
  // horn of the player's car
  const pr = ENG[v && v.type] || ENG.sedan;
  const horn = active && v.controls && v.controls.horn;
  if (active) { to(P.hornA.frequency, pr.hz[0], 0.02); to(P.hornB.frequency, pr.hz[1], 0.02); }
  to(P.hornG.gain, horn ? 0.055 * near : 0, horn ? 0.008 : 0.025);
}

// ───────────────────────── one-shot effects ─────────────────────────
let lastCrash = 0, crashBudget = 0, lastHonk = 0;
function fxCrash(imp, x, z, mine) {
  const t = ctx.currentTime;
  if (t - lastCrash < 0.06) return;
  lastCrash = t;
  const k = clamp((imp - 1.5) / 14, 0.06, 1);
  const out = x === undefined ? B.sfx : spatial(x, z, mine ? 14 : 10, 180);
  if (!out) return;
  // body thump
  tone(t, 95 + 30 * Math.random(), 0.35 + 0.25 * k, { g: 0.32 * k, f2: 34, glide: 0.3, dest: out });
  burst(t, 0.18 + 0.2 * k, { kind: 'brown', ft: 'lowpass', f: 900, f2: 200, g: 0.35 * k, dest: out });
  // metal crunch: inharmonic partials + gritty mid noise
  const base = rnd(180, 320);
  for (const r of [1, 2.76, 5.4]) tone(t + Math.random() * 0.02, base * r, rnd(0.15, 0.45) * (0.5 + k), { type: 'triangle', g: 0.05 * k, dest: out });
  burst(t, 0.12 + 0.25 * k, { kind: 'white', ft: 'bandpass', f: rnd(1200, 2200), q: 1.5, g: 0.16 * k, dest: out });
  if (k > 0.35) burst(t + 0.04, 0.3 * k, { kind: 'white', ft: 'bandpass', f: 600, q: 3, f2: 300, g: 0.08 * k, dest: out });
  // glass
  if (imp > 7) fxGlass(t + 0.01, k, out);
  if (mine) duckRadio(0.3 + 0.4 * (1 - k));
}
function fxGlass(t, k, out) {
  const n = 6 + Math.floor(10 * k);
  for (let i = 0; i < n; i++) {
    const tt = t + Math.pow(Math.random(), 1.8) * 0.6;
    burst(tt, rnd(0.02, 0.07), { kind: 'white', ft: 'highpass', f: rnd(3500, 7000), q: 2, g: rnd(0.03, 0.08) * k, dest: out });
    if (i % 2 === 0) tone(tt, rnd(2800, 6200), rnd(0.04, 0.12), { g: 0.018 * k, dest: out });
  }
}
function fxHonk(x, z, v) {
  const t = ctx.currentTime;
  if (t - lastHonk < 0.25) return;
  lastHonk = t;
  const out = spatial(x, z, 10, 170); if (!out) return;
  const pr = ENG[v && v.type] || ENG.sedan, dbl = Math.random() < 0.35;
  const one = (t0, len) => {
    for (const f of pr.hz) tone(t0, f, 0.06, { type: 'square', g: 0.03, a: 0.01, hold: len, lp: 2200, dest: out });
  };
  one(t, rnd(0.22, 0.4)); if (dbl) one(t + 0.5, 0.18);
}
function fxDoor(x, z, open) {
  const t = ctx.currentTime, out = x === undefined ? B.sfx : (spatial(x, z, 8, 60) || B.sfx);
  if (open) burst(t, 0.05, { kind: 'white', ft: 'bandpass', f: 2600, q: 3, g: 0.06, dest: out });
  const tt = t + (open ? 0.05 : 0);
  burst(tt, 0.14, { kind: 'brown', ft: 'lowpass', f: 320, g: 0.32, dest: out });
  tone(tt, 72, 0.16, { g: 0.2, f2: 50, dest: out });
  burst(tt, 0.02, { kind: 'white', ft: 'highpass', f: 3000, g: 0.05, dest: out });
}
function fxPunch(x, z) {
  const t = ctx.currentTime, out = x === undefined ? B.sfx : (spatial(x, z, 7, 60) || B.sfx);
  burst(t, 0.06, { kind: 'pink', ft: 'bandpass', f: 1400, q: 0.8, f2: 500, g: 0.08, dest: out }); // swish/slap
  tone(t + 0.01, 120, 0.16, { g: 0.3, f2: 45, glide: 0.12, dest: out });
  burst(t + 0.01, 0.1, { kind: 'brown', ft: 'lowpass', f: 600, g: 0.3, dest: out });
}
function fxBodyHit(x, z) {
  const t = ctx.currentTime, out = spatial(x, z, 8, 80); if (!out) return;
  tone(t, 80, 0.2, { g: 0.22, f2: 40, dest: out });
  burst(t, 0.12, { kind: 'brown', ft: 'lowpass', f: 500, g: 0.25, dest: out });
}
let stepSide = 0;
function fxStep(x, z, run) {
  const t = ctx.currentTime, out = spatial(x, z, 6, 40); if (!out) return;
  const wet = roomCur ? 0 : G.env.wet || 0, g = run ? 1 : 0.65; stepSide ^= 1;
  if (roomCur) { if (rev && revLive) out.connect(rev.inG); burst(t, 0.02, { kind: 'white', ft: 'highpass', f: 3200, g: 0.02 * g, dest: out }); } // hard floor + the room
  tone(t, 70 + stepSide * 8 + Math.random() * 6, 0.05, { g: 0.09 * g, f2: 45, dest: out });
  burst(t, 0.05 + 0.02 * Math.random(), { kind: 'white', ft: 'bandpass', f: rnd(900, 1500), q: 0.9, g: 0.05 * g, dest: out });
  if (wet > 0.2) burst(t + 0.01, 0.07, { kind: 'white', ft: 'highpass', f: rnd(3000, 4500), q: 0.7, g: 0.03 * wet * g, dest: out });
}
function fxCash(amount) {
  const t = ctx.currentTime;
  if (amount >= 0) {
    burst(t, 0.03, { kind: 'white', ft: 'highpass', f: 5000, g: 0.025, dest: B.ui });
    tone(t + 0.01, 1568, 0.12, { type: 'triangle', g: 0.05, dest: B.ui });
    tone(t + 0.09, 2093, 0.25, { type: 'triangle', g: 0.05, dest: B.ui });
  } else {
    tone(t, 784, 0.12, { type: 'triangle', g: 0.04, dest: B.ui });
    tone(t + 0.1, 587, 0.22, { type: 'triangle', g: 0.04, dest: B.ui });
  }
}
function bell(t, n, len, g, dest = B.ui) {
  const f = mf(n), c = osc('sine', f), m = osc('sine', f * 3.5), mg = gn(0), a = gn(0);
  mg.gain.setValueAtTime(f * 1.6, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + len);
  chain(m, mg); mg.connect(c.frequency); chain(c, a, dest);
  const end = env(a.gain, t, g, 0.003, 0, len);
  c.start(t); m.start(t); c.stop(end + 0.05); m.stop(end + 0.05); done([c, m], [c, m, mg, a]);
}
function fxMission(state) {
  const t = ctx.currentTime;
  if (state === 'pass') {
    [72, 76, 79, 84].forEach((n, i) => bell(t + i * 0.09, n, 0.6, 0.06));
    for (const n of [60, 64, 67, 71, 74]) rhodes(t + 0.38, n, 1.6, 0.035, B.ui);
    tone(t + 0.38, mf(48), 1.4, { type: 'triangle', g: 0.08, lp: 400, dest: B.ui });
  } else if (state === 'fail') {
    [67, 63, 60].forEach((n, i) => tone(t + i * 0.16, mf(n), 0.5, { type: 'sawtooth', g: 0.04, lp: 1100, dest: B.ui }));
    tone(t + 0.48, mf(42), 1.2, { type: 'sawtooth', g: 0.06, lp: 380, dest: B.ui });
    tone(t + 0.48, mf(49), 1.2, { type: 'sawtooth', g: 0.04, lp: 380, dest: B.ui });
  } else if (state === 'start') {
    bell(t, 76, 0.5, 0.05); bell(t + 0.12, 83, 0.8, 0.05);
  } else {
    bell(t, 88, 0.3, 0.03);
  }
}
function fxAlert(level, up) {
  const t = ctx.currentTime;
  if (up) {
    const n = Math.min(4, 1 + level);
    for (let i = 0; i < n; i++) tone(t + i * 0.11, 520 + i * 90 + level * 30, 0.09, { type: 'square', g: 0.022, f2: 760 + i * 110 + level * 30, glide: 0.08, lp: 2600, dest: B.ui });
  } else {
    bell(t, 79, 0.4, 0.035); bell(t + 0.14, 74, 0.6, 0.03);
  }
}
function fxSting(kind) {
  const t = ctx.currentTime;
  duckRadio(0.15, 2.5);
  tone(t, 55, 1.6, { g: 0.3, f2: 35, glide: 1.2, dest: B.ui });
  burst(t, 1.2, { kind: 'brown', ft: 'lowpass', f: 300, g: 0.25, dest: B.ui });
  const notes = kind === 'wasted' ? [38, 45, 49, 53] : [40, 47, 50, 54];
  for (const n of notes) {
    tone(t + 0.02, mf(n), 2.4, { type: 'sawtooth', g: 0.035, a: 0.05, lp: 900, dest: B.ui, f2: kind === 'wasted' ? mf(n - 2) : undefined, glide: 2.2 });
  }
  if (kind === 'busted') for (let i = 0; i < 3; i++) tone(t + 0.25 + i * 0.32, 880, 0.18, { type: 'square', g: 0.018, lp: 2000, dest: B.ui, f2: 600 });
}
function fxJingle() {
  // an original departure melody, bright bells
  const t = ctx.currentTime + 0.05, sp = place(0, RAIL.z, 30, 260);
  if (sp.g < 0.02) return;
  const out = gn(sp.g * 1.4), p = pan(sp.pan); chain(out, p, B.city);
  setTimeout(() => { try { out.disconnect(); p.disconnect(); } catch (_) { /* */ } }, 6000);
  const mel = [[79, 1], [84, 1], [88, 1], [86, 1], [84, 1], [79, 1], [81, 1], [84, 2], [83, 1], [86, 1], [91, 2], [88, 3]];
  let tt = t;
  for (const [n, d] of mel) { bell(tt, n, 0.55, 0.05, out); tt += d * 0.17; }
}
function duckRadio(depth = 0.35, rec = 1.2) {
  if (!B.duck) return;
  const t = ctx.currentTime, g = B.duck.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(depth, t + 0.04); g.setTargetAtTime(1, t + 0.35, rec * 0.4);
}

// ───────────────────────── music instruments ─────────────────────────
function rhodes(t, n, dur, g, dest) {
  const f = mf(n), c = osc('sine', f), m = osc('sine', f), mg = gn(0), a = gn(0);
  mg.gain.setValueAtTime(f * 2.2, t); mg.gain.exponentialRampToValueAtTime(f * 0.18, t + 0.45);
  chain(m, mg); mg.connect(c.frequency); chain(c, a, dest);
  a.gain.setValueAtTime(0.0001, t); a.gain.linearRampToValueAtTime(g, t + 0.005);
  a.gain.setTargetAtTime(g * 0.3, t + 0.006, 0.55); a.gain.setTargetAtTime(0.0001, t + dur, 0.07);
  const end = t + dur + 0.45;
  c.start(t); m.start(t); c.stop(end); m.stop(end); done([c, m], [c, m, mg, a]);
}
function pad(t, notes, dur, g, dest, cutoff = 1400) {
  const f_ = flt('lowpass', cutoff, 0.8), a = gn(0); chain(f_, a, dest);
  a.gain.setValueAtTime(0.0001, t); a.gain.linearRampToValueAtTime(g, t + Math.min(0.6, dur * 0.3));
  a.gain.setValueAtTime(g, t + dur * 0.8); a.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
  const srcs = [];
  for (const n of notes) for (const d of [-9, 9]) { const o = osc('sawtooth', mf(n)); o.detune.value = d; o.connect(f_); o.start(t); o.stop(t + dur + 0.45); srcs.push(o); }
  done(srcs, [...srcs, f_, a]);
}
function bassNote(t, n, dur, g, dest, kind, cut = 800) {
  const f = mf(n), a = gn(0), nodes = [a], srcs = [];
  let fl;
  if (kind === 'funk') {
    const o1 = osc('sawtooth', f), o2 = osc('square', f); o2.detune.value = -5;
    const g2 = gn(0.4); fl = flt('lowpass', 2200, 4);
    fl.frequency.setValueAtTime(2400, t); fl.frequency.exponentialRampToValueAtTime(320, t + 0.18);
    o1.connect(fl); chain(o2, g2, fl); srcs.push(o1, o2); nodes.push(o1, o2, g2, fl);
  } else if (kind === 'acid') {
    const o1 = osc('sawtooth', f); fl = flt('lowpass', cut, 5);
    fl.frequency.setValueAtTime(Math.min(2400, cut * 1.9), t); fl.frequency.exponentialRampToValueAtTime(cut * 0.6, t + 0.12);
    o1.connect(fl); srcs.push(o1); nodes.push(o1, fl);
  } else if (kind === 'upright') {
    const o1 = osc('triangle', f), o2 = osc('sine', f * 2), g2 = gn(0.25); fl = flt('lowpass', 1100, 1);
    fl.frequency.setValueAtTime(1300, t); fl.frequency.exponentialRampToValueAtTime(450, t + 0.25);
    o1.connect(fl); chain(o2, g2, fl); srcs.push(o1, o2); nodes.push(o1, o2, g2, fl);
  } else { // soft sine bass
    const o1 = osc('sine', f), o2 = osc('triangle', f), g2 = gn(0.3); fl = flt('lowpass', 520, 0.7);
    o1.connect(fl); chain(o2, g2, fl); srcs.push(o1, o2); nodes.push(o1, o2, g2, fl);
  }
  chain(fl, a, dest);
  const pluck = kind === 'upright' || kind === 'funk';
  a.gain.setValueAtTime(0.0001, t); a.gain.linearRampToValueAtTime(g, t + (kind === 'sine' ? 0.02 : 0.006));
  if (pluck) a.gain.setTargetAtTime(g * 0.4, t + 0.01, 0.2);
  a.gain.setTargetAtTime(0.0001, t + dur, 0.04);
  for (const s of srcs) { s.start(t); s.stop(t + dur + 0.25); }
  done(srcs, nodes);
}
function lead(t, n, dur, g, dest, kind) {
  const f = mf(n), a = gn(0), srcs = [], nodes = [a];
  let fl;
  if (kind === 'synth') {
    const o1 = osc('square', f), o2 = osc('sawtooth', f); o2.detune.value = 7;
    const g2 = gn(0.5); fl = flt('lowpass', 1900, 0.8);
    o1.connect(fl); chain(o2, g2, fl); srcs.push(o1, o2); nodes.push(o1, o2, g2, fl);
    const lfo = osc('sine', 5.6), lg = gn(0); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + 0.25);
    chain(lfo, lg); lg.connect(o1.frequency); lg.connect(o2.frequency); srcs.push(lfo); nodes.push(lfo, lg);
  } else if (kind === 'flute') {
    const o1 = osc('triangle', f); fl = flt('lowpass', 1900, 0.7);
    o1.connect(fl); srcs.push(o1); nodes.push(o1, fl);
    const lfo = osc('sine', 4.8), lg = gn(0); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.005, t + 0.3);
    chain(lfo, lg); lg.connect(o1.frequency); srcs.push(lfo); nodes.push(lfo, lg);
  } else if (kind === 'vibes') {
    const o1 = osc('sine', f), o2 = osc('sine', f * 4), g2 = gn(0); fl = gn(1);
    g2.gain.setValueAtTime(0.25, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o1.connect(fl); chain(o2, g2, fl); srcs.push(o1, o2); nodes.push(o1, o2, g2, fl);
  } else { // bell pluck
    const o1 = osc('sine', f), m = osc('sine', f * 2), mg = gn(0); fl = gn(1);
    mg.gain.setValueAtTime(f * 1.2, t); mg.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.2);
    chain(m, mg); mg.connect(o1.frequency); o1.connect(fl); srcs.push(o1, m); nodes.push(o1, m, mg, fl);
  }
  chain(fl, a, dest);
  const att = kind === 'flute' ? 0.05 : kind === 'synth' ? 0.012 : 0.003;
  a.gain.setValueAtTime(0.0001, t); a.gain.linearRampToValueAtTime(g, t + att);
  if (kind === 'vibes' || kind === 'bell') a.gain.setTargetAtTime(g * 0.2, t + att, kind === 'vibes' ? 0.35 : 0.12);
  a.gain.setTargetAtTime(0.0001, t + dur, kind === 'flute' ? 0.08 : 0.05);
  for (const s of srcs) { s.start(t); s.stop(t + dur + 0.4); }
  done(srcs, nodes);
}
// drums
function kick(t, g, dest, f0 = 150, f1 = 45, dec = 0.32, click = 0) {
  tone(t, f0, dec, { g, f2: f1, glide: 0.09, dest });
  if (click) burst(t, 0.012, { kind: 'white', ft: 'highpass', f: 2500, g: g * click, dest });
}
function snare(t, g, dest, nf = 1900, dec = 0.15, body = 190) {
  burst(t, dec, { kind: 'white', ft: 'bandpass', f: nf, q: 0.7, g, dest });
  tone(t, body, 0.07, { type: 'triangle', g: g * 0.7, f2: body * 0.8, dest });
}
function clap(t, g, dest) {
  for (let i = 0; i < 3; i++) burst(t + i * 0.011, i === 2 ? 0.14 : 0.012, { kind: 'white', ft: 'bandpass', f: 1250, q: 1.4, g, dest });
}
function hat(t, g, dest, open = 0) { burst(t, open ? 0.06 + open * 0.25 : 0.035, { kind: 'white', ft: 'highpass', f: 7200, q: 0.8, g, dest }); }
function ride(t, g, dest) {
  burst(t, 0.45, { kind: 'white', ft: 'bandpass', f: 7600, q: 1.2, g, dest });
  tone(t, 3150, 0.35, { type: 'triangle', g: g * 0.1, dest, lp: 6000 });
}
function brush(t, g, dest, len = 0.18) { burst(t, len, { kind: 'white', ft: 'bandpass', f: 3200, q: 0.5, a: 0.02, g, dest }); }
function rim(t, g, dest) { tone(t, 1700, 0.025, { type: 'triangle', g, dest }); burst(t, 0.015, { kind: 'white', ft: 'bandpass', f: 2600, q: 2, g: g * 0.6, dest }); }
function tom(t, f, g, dest) { tone(t, f, 0.25, { g, f2: f * 0.6, glide: 0.2, dest }); }
function crash(t, g, dest) { burst(t, 1.6, { kind: 'white', ft: 'highpass', f: 4500, q: 0.5, g, dest }); }

// ───────────────────────── harmony helpers ─────────────────────────
const Q = {
  maj7: [0, 4, 7, 11, 14], m7: [0, 3, 7, 10, 14], m9: [0, 3, 7, 10, 14], '7': [0, 4, 7, 10, 14], '7b9': [0, 4, 7, 10, 13],
  '6': [0, 4, 7, 9, 14], sus: [0, 5, 7, 10, 14], m7b5: [0, 3, 6, 10],
};
const MAJ = [0, 2, 4, 5, 7, 9, 11];
const mod12 = n => ((n % 12) + 12) % 12;
function voicing(key, ch, lo = 55, hi = 71) {
  const r = key + ch[0], out = [];
  for (const iv of Q[ch[1]].slice(1)) { let n = r + iv; while (n < lo) n += 12; while (n >= hi) n -= 12; if (!out.includes(n)) out.push(n); }
  return out.sort((a, b) => a - b);
}
function bassRoot(key, ch) { return 28 + mod12(key + ch[0] - 4); } // E1..D#2
function chordPcs(key, ch) { const r = key + ch[0]; return Q[ch[1]].map(x => mod12(r + x)); }
function nearPc(pc, prev, lo, hi) { let best = lo, bd = 1e9; for (let n = lo; n <= hi; n++) if (mod12(n) === pc && Math.abs(n - prev) < bd) { bd = Math.abs(n - prev); best = n; } return best; }
function buildScale(key, lo, hi) { const a = []; for (let n = lo; n <= hi; n++) if (MAJ.includes(mod12(n - key))) a.push(n); return a; }
const MOVES = [-2, -1, -1, -1, 1, 1, 1, 2, 0, 3, -3, -1, 1];
function leadPick(R, ch, strong, rf) {
  const sc = R.scale; let i = R.li;
  i += MOVES[Math.floor(rf() * MOVES.length)];
  if (i < 2) i += 3; if (i > sc.length - 3) i -= 3;
  let n = sc[i];
  if (strong) {
    const pcs = chordPcs(R.def.key, ch);
    for (let d = 0; d < 4; d++) { if (pcs.includes(mod12(n + d))) { n += d; break; } if (pcs.includes(mod12(n - d))) { n -= d; break; } }
  }
  R.li = i; return n;
}
/** Chord at a step of a bar (bars hold 1 or 2 chords) and the chord after it. */
function chordAt(R, bar, i) { const b = R.def.song(bar); return b.length > 1 && i >= R.spb / 2 ? b[1] : b[0]; }
function nextChord(R, bar, i) { const b = R.def.song(bar); return b.length > 1 && i < R.spb / 2 ? b[1] : R.def.song(bar + 1)[0]; }
function bassDeg(R, bar, i, kind) {
  const ch = chordAt(R, bar, i), r = bassRoot(R.def.key, ch), q = Q[ch[1]];
  switch (kind) {
    case 'R': return r;
    case 'O': return r + 12;
    case '5': return r + q[2];
    case '7': return r + q[3];
    case '3': return r + q[1];
    case 'A': { const nr = bassRoot(R.def.key, nextChord(R, bar, i)); return nr + (Math.random() < 0.5 ? -1 : 1); }
    default: return r;
  }
}
const euclid = (k, n, rot = 0) => { const a = []; for (let i = 0; i < n; i++) a.push(((i + rot) * k) % n < k); return a; };

// ───────────────────────── stations ─────────────────────────
// Each: {key, bpm, div (steps per beat), swing (0.5 straight), song(bar) → [[rel, quality], ...], setup(R), play(R, bar, i, t)}
const CITY_A = [[[5, 'maj7']], [[4, '7']], [[9, 'm7']], [[7, 'm7'], [0, '7']]];
const CITY_B = [[[2, 'm7']], [[7, '7']], [[0, 'maj7']], [[9, 'm7']]];
const CITY_C = [[[5, 'maj7']], [[7, '6']], [[4, 'm7']], [[9, 'm7']]];
const CITY_BASS = [
  [[0, 'R', 3], [3, 'R', 1], [6, 'O', 1], [7, 'R', 2], [10, '5', 1], [11, 'O', 1], [14, 'R', 1], [15, 'A', 1]],
  [[0, 'R', 2], [2, 'G', 1], [4, 'O', 1], [6, 'R', 2], [9, '5', 1], [10, '7', 2], [13, 'O', 1], [15, 'A', 1]],
];
const CITY_RH = [
  [[0, 3], [3, 3], [6, 2], [10, 2], [12, 4]], [[2, 2], [4, 2], [7, 3], [10, 1], [11, 5]],
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 2], [14, 2]], [[0, 6], [6, 2], [8, 2], [11, 5]], [[3, 1], [4, 2], [6, 2], [8, 6], [14, 2]],
];
const CITY_RH2 = [[[0, 4], [4, 2], [6, 10]], [[0, 2], [2, 2], [4, 12]], [[2, 2], [4, 4], [8, 8]], [[0, 3], [3, 3], [6, 10]]];
const CITY_COMP = [[[0, 5], [6, 2], [10, 4]], [[2, 2], [6, 3], [11, 4]], [[0, 2], [3, 2], [8, 3], [14, 2]]];

const DEFS = [null, {
  // ── シティFM 88.8 — city-pop / funk
  key: 2, bpm: 108, div: 4, swing: 0.545,
  song(bar) { const s = Math.floor(bar / 8) % 4; return (s === 2 ? CITY_B : s === 3 ? CITY_C : CITY_A)[bar % 4]; },
  setup(R) { R.scale = buildScale(this.key, 64, 91); R.li = 8; },
  play(R, bar, i, t) {
    const D = R.in, cyc = bar % 32, sec = cyc >> 3, sd = R.sd;
    const fill = bar % 8 === 7 && i >= 12;
    if (i === 0 && cyc % 8 === 0) crash(t, 0.05, R.Rt);
    const kp = [[0, 8, 10], [0, 6, 8], [0, 3, 8, 14]][(bar >> 1) % 3];
    if (kp.includes(i) && !fill) kick(t, 0.42, D, 140, 48, 0.3);
    if (i === 4 || i === 12) { snare(t, 0.17, D, 2000, 0.16, 200); if (sec >= 2 && i === 12) clap(t + 0.004, 0.07, D); }
    else if (!fill && (i === 7 || i === 9 || i === 15) && Math.random() < 0.3) snare(t, 0.03, D);
    if (fill) { tom(t, [220, 180, 150, 120][i - 12], 0.18, D); if (i % 2) snare(t, 0.08, D); }
    else if (i === 14 && bar % 2 === 1) hat(t, 0.045, R.Rt, 1);
    else hat(t, (i % 4 === 0 ? 0.05 : i % 2 === 0 ? 0.04 : 0.024) * rnd(0.8, 1.15), R.Rt);
    // bass
    for (const [st, k, len] of CITY_BASS[sec >= 2 ? 1 : 0]) if (st === i) {
      if (k === 'G') { bassNote(t, bassDeg(R, bar, i, 'R') + 12, R.sd * 0.4, 0.07, D, 'funk'); continue; }
      bassNote(t, bassDeg(R, bar, i, k), sd * len * 0.85, 0.2, D, 'funk');
    }
    // keys
    const ch = chordAt(R, bar, i);
    for (const [st, len] of CITY_COMP[(bar + sec) % 3]) if (st === i) {
      const v = voicing(this.key, ch, 57, 74); v.forEach((n, k) => rhodes(t + k * 0.004, n, sd * len, 0.045, R.Lt));
    }
    if (sec >= 2 && (i === 0 || (i === 8 && R.def.song(bar).length > 1))) pad(t, voicing(this.key, ch, 60, 79), sd * (R.def.song(bar).length > 1 ? 8 : 16), 0.018, D, 1600);
    // lead melody (motif repeats A A' B A'')
    if (sec >= 1) {
      if (i === 0 && bar % 2 === 0) {
        const u = (bar >> 1) % 4, seed = R.seed * 31 + [0, 0, 1, 2][u] + (bar >> 3) * 7;
        R.lr = rng(seed); R.li = 6 + (seed % 5); R.rh = CITY_RH[seed % CITY_RH.length]; R.rh2 = CITY_RH2[(seed >> 2) % CITY_RH2.length];
      }
      if (!R.lr) return;
      const rh = bar % 2 === 0 ? R.rh : R.rh2;
      for (const [st, len] of rh) if (st === i) lead(t, leadPick(R, ch, i % 4 === 0 || len >= 4, R.lr), sd * len * 0.92, 0.04, D, 'synth');
    }
  },
}, {
  // ── 深夜便 — lo-fi hip-hop
  key: 3, bpm: 78, div: 4, swing: 0.6,
  song(bar) {
    const A = [[[2, 'm9']], [[7, '7']], [[0, 'maj7']], [[9, '7b9']]];
    const Bp = [[[5, 'maj7']], [[4, 'm7']], [[2, 'm9']], [[7, 'sus'], [7, '7']]];
    return ((bar >> 3) % 2 ? Bp : A)[bar % 4];
  },
  setup(R) {
    R.scale = buildScale(this.key, 63, 86); R.li = 6;
    // tape wobble (modulated delay) → warm low-pass; vinyl crackle beside it
    const lp = flt('lowpass', 3200, 0.6), dl = ctx.createDelay(0.1), lfo = osc('sine', 0.33), lg = gn(0.0016);
    dl.delayTime.value = 0.012; chain(lfo, lg); lg.connect(dl.delayTime); lfo.start();
    R.in.disconnect(); chain(R.in, dl, lp, R.bus);
    const cr = nsrc('vinyl', true), cg = gn(0.11), chp = flt('highpass', 300); chain(cr, chp, cg, R.bus); cr.start(0, Math.random());
    R.keep.push(lp, dl, lfo, lg, cr, cg, chp); R.srcs.push(lfo, cr);
  },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, cyc = bar % 16;
    if (i === 0 || i === 10 || (i === 7 && Math.random() < 0.4) || (i === 15 && bar % 4 === 3)) kick(t, i === 0 ? 0.45 : 0.32, D, 115, 42, 0.36);
    if (i === 4 || i === 12) snare(t + 0.022, 0.12, D, 1500, 0.2, 170);
    if (i === 15 && Math.random() < 0.25) rim(t, 0.05, D);
    if (i % 2 === 0 && Math.random() > 0.12) hat(t, i % 4 === 0 ? 0.03 : 0.022, R.Rt);
    else if (Math.random() < 0.3) hat(t, 0.01, R.Rt);
    // bass
    if (i === 0) bassNote(t, bassDeg(R, bar, i, 'R'), sd * 6, 0.32, D, 'sine');
    if (i === 7 && Math.random() < 0.6) bassNote(t, bassDeg(R, bar, i, 'R'), sd * 2, 0.24, D, 'sine');
    if (i === 10) bassNote(t, bassDeg(R, bar, i, Math.random() < 0.5 ? '5' : 'O'), sd * 3, 0.26, D, 'sine');
    if (i === 14 && Math.random() < 0.7) bassNote(t, bassDeg(R, bar, i, 'A'), sd * 1.5, 0.22, D, 'sine');
    // keys: one lazy strum per chord, sometimes a high re-voice
    const b = this.song(bar), ch = chordAt(R, bar, i);
    if (i === 0 || (i === 8 && b.length > 1)) {
      const v = voicing(this.key, ch, 55, 72), len = b.length > 1 ? 7.5 : 15;
      v.forEach((n, k) => rhodes(t + k * 0.022, n, sd * len, 0.05, R.Lt));
    }
    if (i === 10 && b.length === 1 && Math.random() < 0.3) voicing(this.key, ch, 67, 82).forEach((n, k) => rhodes(t + k * 0.015, n, sd * 5, 0.025, R.Lt));
    // sparse flute line in the second half of each 8 bars
    if (cyc % 8 >= 4) {
      if (i === 0 && bar % 2 === 0) { const seed = R.seed + (bar >> 3) * 13 + ((bar >> 1) % 2) * 3; R.lr = rng(seed); R.li = 5 + (seed % 4); }
      if (!R.lr) return;
      const rh = bar % 2 === 0 ? [[0, 4], [6, 2], [8, 6]] : [[2, 2], [4, 6], [12, 4]];
      for (const [st, len] of rh) if (st === i) lead(t + 0.01, leadPick(R, ch, len >= 4, R.lr), sd * len * 0.95, 0.045, D, 'flute');
    }
  },
}, {
  // ── AKARI TECHNO — minimal techno
  key: 9, bpm: 128, div: 4, swing: 0.5,
  song(bar) { return bar % 8 < 6 ? [[0, 'm9']] : [[8, 'maj7']]; },
  setup(R) {
    R.scale = buildScale(this.key - 9 + 0, 69, 93); // A natural minor = C major set
    R.li = 4;
    const dl = ctx.createDelay(1), fb = gn(0.36), lp = flt('lowpass', 2300, 0.7), wet = gn(0.45);
    dl.delayTime.value = R.sd * 3; chain(dl, lp, fb, dl); chain(lp, wet, R.bus);
    R.fx = gn(1); R.fx.connect(R.in); R.fx.connect(dl);
    R.keep.push(dl, fb, lp, wet, R.fx);
  },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, cyc = bar % 32, brk = cyc >= 28;
    const ch = chordAt(R, bar, i), sweep = 260 + 900 * (0.5 - 0.5 * Math.cos((bar % 16) / 16 * Math.PI * 2));
    if (i === 0 && cyc === 0) crash(t, 0.04, R.Rt);
    if (!brk && i % 4 === 0) kick(t, 0.55, D, 165, 42, 0.42, 0.25);
    if (!brk || cyc === 31) {
      if (i % 4 === 2) hat(t, 0.055, R.Rt, 0.35);
      if (cyc >= 4) hat(t, (i % 4 === 3 ? 0.03 : 0.016) * rnd(0.8, 1.2), R.Lt);
      if (cyc >= 8 && (i === 4 || i === 12)) clap(t, 0.075, R.Lt);
      if (cyc >= 12 && euclid(5, 16, bar >> 4)[i]) rim(t, 0.035, R.Rt);
      if (i % 4 === 2 || (i === 15 && bar % 2 === 1)) bassNote(t, bassDeg(R, bar, i, bar % 4 === 3 && i === 14 ? 'O' : 'R') + 12, sd * 0.9, 0.17, D, 'acid', sweep);
    }
    if (cyc >= 4 && !brk && (i === 3 || i === 10)) {
      const v = voicing(this.key, ch, 57, 72);
      for (const n of v) tone(t, mf(n), sd * 1.4, { type: 'sawtooth', g: 0.018, lp: 900 + sweep, q: 2, dest: R.fx });
    }
    if (brk && i === 0) pad(t, voicing(this.key, ch, 57, 76), sd * 16, 0.02, D, 1200 + (cyc - 28) * 400);
    if (cyc === 30 && i === 0) burst(t, sd * 32, { kind: 'white', ft: 'bandpass', f: 400, f2: 7000, q: 2, a: sd * 28, g: 0.05, dest: D });
    if (cyc >= 16 && cyc < 28) {
      const pcs = Q[ch[1]].slice(0, 4), k = i % 8, n = this.key + ch[0] + pcs[k % 4] + 12 * (k >> 2) + 12;
      lead(t, n + 12 * (n < 64 ? 1 : 0), sd * 0.8, i % 4 === 0 ? 0.028 : 0.018, R.fx, 'bell');
    }
  },
}, {
  // ── ミッドナイト・ジャズ — brushed swing (8th-note grid)
  key: 5, bpm: 138, div: 2, swing: 0.66,
  song(bar) {
    const A = [[[0, 'maj7']], [[9, '7']], [[2, 'm7']], [[7, '7']], [[4, 'm7'], [9, '7']], [[2, 'm7'], [7, '7']], [[0, '6'], [9, '7']], [[2, 'm7'], [7, '7']]];
    const Bb = [[[4, '7']], [[4, '7']], [[9, '7']], [[9, '7']], [[2, '7']], [[2, '7']], [[7, '7']], [[7, '7']]];
    const c = bar % 32; return (c >> 3 === 2 ? Bb : A)[c % 8];
  },
  setup(R) { R.scale = buildScale(this.key, 62, 86); R.li = 7; R.bassPrev = 40; R.solo = 0; },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, beat = i >> 1, c = bar % 32;
    // drums
    if (i % 2 === 0) ride(t, beat % 2 ? 0.05 : 0.038, R.Rt);
    if (i === 3 || i === 7) ride(t, 0.026, R.Rt);
    if (i === 2 || i === 6) { hat(t, 0.03, R.Lt); brush(t, 0.05, R.Lt, 0.2); }
    if (i % 2 === 0) kick(t, 0.07, D, 80, 50, 0.15);
    if (i % 2 === 1 && Math.random() < 0.1) snare(t, 0.035, R.Lt, 2500, 0.08, 220);
    if (bar % 8 === 7 && i === 7) snare(t, 0.06, R.Lt, 2500, 0.1, 220);
    // walking bass on the beats
    if (i % 2 === 0) {
      const b = this.song(bar), two = b.length > 1, ch = chordAt(R, bar, i), q = Q[ch[1]];
      const root = mod12(this.key + ch[0]);
      let n;
      if (beat === 0 || (two && beat === 2)) n = nearPc(root, R.bassPrev, 31, 50);
      else if (beat === 3 || (two && beat === 1)) { const nx = nextChord(R, bar, i); const nr = nearPc(mod12(this.key + nx[0]), R.bassPrev, 31, 50); n = nr + (Math.random() < 0.6 ? -1 : 1); }
      else { const iv = q[1 + Math.floor(Math.random() * 3)]; n = nearPc(mod12(root + iv), R.bassPrev + (Math.random() < 0.5 ? 2 : -2), 31, 50); }
      R.bassPrev = n; bassNote(t, n, sd * 1.7, 0.3, D, 'upright');
    }
    // electric piano comping (Charleston-ish)
    const ch = chordAt(R, bar, i);
    if (i === 0) R.comp = [[[0, 2]], [[0, 1], [3, 3]], [[1, 2], [5, 2]], [[3, 2], [6, 1]], [[2, 1], [5, 3]]][Math.floor(Math.random() * 5)];
    if (R.comp) for (const [st, len] of R.comp) if (st === i) voicing(this.key, ch, 53, 70).forEach((n, k) => rhodes(t + k * 0.006, n, sd * len * 0.85, 0.04, R.Lt));
    // vibes: sparse "head" first 8 bars, then improvised phrases
    if (c < 8) {
      if (i === 0 && c % 2 === 0) { R.lr = rng(R.seed + c); R.li = 7; }
      if (R.lr && (i === 0 || i === 3 || (i === 4 && c % 2 === 1))) lead(t, leadPick(R, ch, true, R.lr), sd * 2.5, 0.05, D, 'vibes');
    } else {
      if (R.solo <= 0 && i % 2 === 0 && Math.random() < 0.28) R.solo = 3 + Math.floor(Math.random() * 6);
      if (R.solo > 0) {
        R.solo--;
        const long = Math.random() < 0.15;
        lead(t, leadPick(R, ch, i % 2 === 0, Math.random), sd * (long ? 2 : 1.1), i % 2 ? 0.038 : 0.05, D, 'vibes');
      }
    }
  },
}];

function stationStart(idx) {
  stationStop();
  const def = DEFS[idx]; if (!def || !ctx) return;
  const t = ctx.currentTime;
  const bus = gn(0); bus.connect(B.musicIn);
  bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(idx === 2 ? 0.52 : idx === 3 ? 0.9 : 0.8, t + 0.6);
  const inp = gn(1); inp.connect(bus);
  const L = pan(-0.3), Rr = pan(0.3); L.connect(inp); Rr.connect(inp);
  const sd = 60 / def.bpm / def.div;
  rt = { def, idx, bus, in: inp, Lt: L, Rt: Rr, keep: [inp, L, Rr], srcs: [], step: 0, nextT: t + 0.12, sd, spb: def.div * 4, seed: (Math.random() * 1e6) | 0, lr: null };
  try { def.setup(rt); } catch (e) { console.error('[audio station]', e); }
  // the scheduler: setInterval keeps time when frames are slow; update() also pumps it.
  radioTimer = setInterval(pump, 25);
}
function stationStop() {
  if (radioTimer) { clearInterval(radioTimer); radioTimer = 0; }
  if (!rt) return;
  const R = rt; rt = null;
  try {
    const t = ctx.currentTime; R.bus.gain.cancelScheduledValues(t); R.bus.gain.setValueAtTime(R.bus.gain.value, t); R.bus.gain.linearRampToValueAtTime(0, t + 0.35);
    for (const s of R.srcs) s.stop(t + 0.5);
  } catch (_) { /* */ }
  setTimeout(() => { for (const n of [...R.keep, R.bus]) { try { n.disconnect(); } catch (_) { /* */ } } }, 900);
}
function pump() {
  try { if (rt && ctx) pumpR(rt); } catch (e) { console.error('[audio radio]', e); stationStop(); }
}
/** Step scheduler shared by the radio and the in-room music. */
function pumpR(R) {
  const now = ctx.currentTime;
  if (R.nextT < now - 0.25) R.nextT = now + 0.05; // tab was throttled: skip ahead, never burst
  const ahead = now + 0.12; let guard = 0;
  while (R.nextT < ahead && guard++ < 16) {
    const i = R.step % R.spb, bar = Math.floor(R.step / R.spb);
    const sw = i % 2 ? (R.def.swing - 0.5) * 2 * R.sd : 0;
    const t = R.nextT + sw + (Math.random() - 0.5) * 0.006;
    R.def.play(R, bar, i, Math.max(now, t));
    R.nextT += R.sd; R.step++;
  }
}
function setStation(idx, announce = true) {
  stationIdx = ((idx % STATIONS.length) + STATIONS.length) % STATIONS.length;
  G.radio = { station: stationIdx, name: STATIONS[stationIdx] };
  const inCar = !!(G.player && G.player.inVehicle) && G.mode !== 'title';
  if (ctx && booted) { if (inCar && stationIdx > 0) stationStart(stationIdx); else stationStop(); }
  if (ctx && booted && announce) burst(ctx.currentTime, 0.12, { kind: 'white', ft: 'bandpass', f: 2500, q: 0.6, g: 0.025, dest: B.ui }); // tuning hiss
  if (announce) G.emit('radio', { index: stationIdx, name: STATIONS[stationIdx] });
}

// ───────────────────────── city: pass-bys, sirens, signals, train, rain, steps ─────────────────────────
const cand = [];
function passUpdate(playerV) {
  cand.length = 0;
  for (const v of G.vehicles) {
    if (!v || v.removed || v === playerV || v.parked || !v.pos) continue;
    const s = Math.abs(v.speed || 0); if (s < 2) continue;
    const dx = v.pos.x - cam.x, dz = v.pos.z - cam.z, d2 = dx * dx + dz * dz;
    if (d2 > 55 * 55) continue;
    v.__ad = d2; cand.push(v);
  }
  cand.sort((a, b) => a.__ad - b.__ad); if (cand.length > 4) cand.length = 4;
  for (const p of P.pass) if (p.v && !cand.includes(p.v)) p.v = null;
  for (const v of cand) {
    if (P.pass.some(p => p.v === v)) continue;
    const free = P.pass.find(p => !p.v); if (free) free.v = v;
  }
  for (const p of P.pass) {
    const v = p.v;
    if (!v) { to(p.g.gain, 0, 0.15); continue; }
    const s = Math.abs(v.speed || 0), sp = place(v.pos.x, v.pos.z, 6, 55);
    const dx = v.pos.x - cam.x, dz = v.pos.z - cam.z, d = Math.max(1, sp.d);
    const vr = ((v.vel ? v.vel.x : 0) * dx + (v.vel ? v.vel.z : 0) * dz) / d; // + = moving away
    const dop = clamp(343 / (343 + vr), 0.85, 1.18);
    const big = v.type === 'bus' || v.type === 'van' || v.type === 'suv' ? 0.75 : v.type === 'kei' || v.type === 'keitruck' || v.type === 'hatch' ? 1.25
      : v.type === 'bike' || v.type === 'pbike' ? 2.2 : v.type === 'scooter' ? 1.8 : 1;
    to(p.g.gain, clamp(s / 14, 0.25, 1.2) * 0.05 * sp.g, 0.08);
    to(p.p.pan, sp.pan, 0.05);
    to(p.nf.frequency, (380 + s * 26) * dop, 0.06);
    to(p.o.frequency, (22 + s * 2.4) * dop * big, 0.06);
    to(p.of.frequency, 260 + s * 14, 0.1);
  }
}
const sirCand = [];
function sirenUpdate() {
  sirCand.length = 0;
  for (const v of G.vehicles) {
    if (!v || v.removed || !v.siren || !v.pos) continue;
    const dx = v.pos.x - cam.x, dz = v.pos.z - cam.z; v.__sd = dx * dx + dz * dz;
    if (v.__sd < 300 * 300) sirCand.push(v);
  }
  sirCand.sort((a, b) => a.__sd - b.__sd); if (sirCand.length > 2) sirCand.length = 2;
  for (const s of P.sir) if (s.v && !sirCand.includes(s.v)) s.v = null;
  for (const v of sirCand) { if (P.sir.some(s => s.v === v)) continue; const f = P.sir.find(s => !s.v); if (f) { f.v = v; f.ph = Math.random() * 4; } }
  const T = G.time || 0;
  for (const s of P.sir) {
    const v = s.v;
    if (!v) { to(s.g.gain, 0, 0.2); continue; }
    // Japanese patrol-car wail: rise ~1.3 s, fall ~2.4 s
    const u = (T + s.ph) % 3.7;
    const k = u < 1.3 ? Math.sin((u / 1.3) * Math.PI / 2) : 1 - smoothstep(1.3, 3.7, u);
    // loud inside 15 m, falls off gently (≈ −8 dB at 80 m, still clear at 100 m), gone past 300 m; plain pan, no Doppler
    const sp = place(v.pos.x, v.pos.z, 14, 300), d = Math.max(1, sp.d);
    const f = 480 + 420 * k;
    to(s.a.frequency, f, 0.02); to(s.b.frequency, f * 1.004, 0.02);
    to(s.f.frequency, 700 + 2800 / (1 + d / 40), 0.1);
    const near = Math.min(1, Math.pow(15 / d, 0.55)) * (1 - smoothstep(240, 300, d));
    to(s.g.gain, 0.2 * near, 0.08);
    to(s.p.pan, sp.pan, 0.05);
  }
}
let sigNext = 0, sigFlip = 0;
function signalUpdate() {
  const n = nearestNode(cam.x, cam.z); if (!n) return;
  const dx = n.x - cam.x, dz = n.z - cam.z, d = Math.sqrt(dx * dx + dz * dz);
  if (d > 45) return;
  const st = signalState(n, G.time || 0); if (!st) return;
  let kind = null;
  if (n.scramble && st.scramble === 'walk') kind = sigFlip ? 'piyo' : 'kakko';
  else if (st.pedEW === 'walk') kind = 'piyo';
  else if (st.pedNS === 'walk') kind = 'kakko';
  const t = ctx.currentTime;
  if (!kind) { sigNext = Math.max(sigNext, t); return; }
  if (t < sigNext) return;
  sigFlip ^= 1;
  // two speakers either side of the road answer each other
  const off = kind === 'piyo' ? 0 : 1, side = sigFlip ? 1 : -1;
  const sx = n.x + (off ? side * (n.hx + 3) : 0), sz = n.z + (off ? 0 : side * (n.hz + 3));
  const sp = place(sx, sz, 10, 60); const g = 0.045 * sp.g; if (g < 0.002) { sigNext = t + 1; return; }
  const out = gn(1), p = pan(sp.pan); chain(out, p, B.city);
  setTimeout(() => { try { out.disconnect(); p.disconnect(); } catch (_) { /* */ } }, 3000);
  if (kind === 'piyo') {
    const chirp = t0 => { tone(t0, 2500, 0.12, { g, f2: 3300, glide: 0.035, dest: out, a: 0.006 }); tone(t0 + 0.04, 3300, 0.1, { g: g * 0.8, f2: 1900, glide: 0.1, dest: out }); };
    chirp(t); chirp(t + 0.2);
    sigNext = t + 1.05;
  } else {
    const note = (t0, f, len, gg) => { tone(t0, f, len, { type: 'triangle', g: gg, a: 0.01, hold: len * 0.4, dest: out }); };
    if (sigFlip) { note(t, 1050, 0.12, g); note(t + 0.2, 880, 0.3, g); }
    else { note(t, 1050, 0.1, g * 0.8); note(t + 0.16, 1050, 0.1, g * 0.8); note(t + 0.32, 880, 0.3, g * 0.8); }
    sigNext = t + 1.6;
  }
}
let clackT = 0, jingleCool = 0, trainWasStopped = false;
function trainUpdate(dt) {
  const tr = G.world && G.world.train;
  if (!tr || !tr.active) { to(P.trainG.gain, 0, 0.3); return; }
  const spd = Math.abs(tr.speed || 0), sp = place(tr.x, tr.z, 25, 320);
  const mov = clamp(spd / 12, 0, 1);
  to(P.trainG.gain, (0.04 + 0.18 * mov) * sp.g, 0.2);
  to(P.trainP.pan, sp.pan * 0.6, 0.1);
  to(P.trainF.frequency, 90 + spd * 6, 0.2);
  to(P.trainHumO.frequency, 40 + spd * 2.5, 0.2);
  if (spd > 2 && sp.g > 0.03) {
    clackT -= dt;
    if (clackT <= 0) {
      clackT = clamp(20 / spd, 0.25, 3);
      const t = ctx.currentTime, gap = clamp(2.2 / spd, 0.07, 0.3), out = spatial(tr.x, tr.z, 25, 320, B.city);
      if (out) for (const dt2 of [0, gap]) {
        burst(t + dt2, 0.05, { kind: 'brown', ft: 'lowpass', f: 900, g: 0.18 * mov, dest: out });
        tone(t + dt2, 150, 0.05, { type: 'triangle', g: 0.06 * mov, dest: out });
      }
    }
  }
  jingleCool -= dt;
  const stopped = spd < 0.6 && Math.abs(tr.x) < 80;
  if (stopped && !trainWasStopped && jingleCool <= 0) { fxJingle(); jingleCool = 25; }
  trainWasStopped = stopped;
}
let stepAcc = 0;
function footUpdate(p, dt) {
  if (!p || p.inVehicle || p.state !== 'foot' || p.dead || p.airborne) { stepAcc = 0; return; }
  const s = p.speed || 0; if (s < 0.6) { stepAcc = 0.6; return; }
  const run = s > 3.6, stride = run ? 1.35 : 0.78;
  stepAcc += s * dt / stride;
  if (stepAcc >= 1) { stepAcc -= 1; fxStep(p.pos.x, p.pos.z, run); }
}
let distEventT = 8, ambWander = 0.04;
function ambUpdate(dt, inCar) {
  const rain = clamp(G.env.rain || 0, 0, 1), title = G.mode === 'title';
  const ins = inCar ? 0.6 : 1;
  ambWander += (Math.random() - 0.5) * dt * 0.02; ambWander = clamp(ambWander, 0.025, 0.06);
  to(P.humG.gain, 0.05 * ins, 0.5);
  to(P.trafG.gain, ambWander * ins, 0.5);
  to(P.airG.gain, 0.006 * ins, 0.5);
  to(P.mainsG.gain, 0.004, 0.5);
  to(P.rainG.gain, rain * (inCar ? 0.05 : 0.07), 0.4);
  to(P.rainF.frequency, inCar ? 2200 : 7000, 0.3);
  to(P.rainLowG.gain, rain * 0.04, 0.4);
  // drops: patter on the pavement / drumming on the roof
  if (rain > 0.05) {
    let n = Math.min(3, Math.floor(rain * (inCar ? 45 : 30) * dt + Math.random()));
    const t = ctx.currentTime;
    while (n-- > 0) {
      const tt = t + Math.random() * 0.03, p = pan(rnd(-0.8, 0.8));
      const g = gn(1); chain(g, p, B.amb);
      setTimeout(() => { try { g.disconnect(); p.disconnect(); } catch (_) { /* */ } }, 600);
      if (inCar) burst(tt, rnd(0.02, 0.05), { kind: 'white', ft: 'bandpass', f: rnd(500, 1400), q: 1.5, g: rnd(0.04, 0.09) * rain, dest: g });
      else burst(tt, rnd(0.01, 0.03), { kind: 'white', ft: 'bandpass', f: rnd(2200, 6000), q: 1.2, g: rnd(0.015, 0.045) * rain, dest: g });
    }
  }
  // a distant horn now and then (play only)
  if (!title && (distEventT -= dt) <= 0) {
    distEventT = rnd(7, 18);
    const a = Math.random() * Math.PI * 2, r = rnd(70, 140);
    const x = cam.x + Math.cos(a) * r, z = cam.z + Math.sin(a) * r, out = spatial(x, z, 10, 200, B.amb);
    if (out) { const t = ctx.currentTime, f0 = rnd(380, 470); for (const f of [f0, f0 * 1.25]) tone(t, f, 0.08, { type: 'square', g: 0.02, hold: rnd(0.15, 0.4), lp: 900, dest: out }); }
  }
}

// ───────────────────────── v2: nitro ─────────────────────────
let jet = null, boostOn = false, boostT = 0;
function jetBuild() {
  jet = { g: gn(0), nF: flt('bandpass', 900, 1.1) };
  loopNoise('pink', jet.nF, jet.g);
  jet.o = osc('sawtooth', 300); jet.oF = flt('lowpass', 1400, 2); jet.oG = gn(0.1); chain(jet.o, jet.oF, jet.oG, jet.g); jet.o.start();
  jet.g.connect(B.veh);
}
function nitroUpdate(v, active, near) {
  const b = active ? clamp((G.fx && G.fx.boost) || (v && v.boosting ? 1 : 0), 0, 1) : 0;
  if (!jet) { if (b <= 0) return; jetBuild(); }
  if (boostOn && active) boostT += G.rawDt || G.dt || 0.016;
  const rise = clamp(boostT / 2.5, 0, 1);
  to(jet.g.gain, b * 0.05 * near, 0.06);
  to(jet.nF.frequency, 700 + 1500 * rise + 500 * b, 0.1);
  to(jet.o.frequency, 240 + 560 * rise, 0.15);
}
function fxBoost(on) {
  const t = ctx.currentTime;
  if (on) {
    burst(t, 0.6, { kind: 'pink', ft: 'bandpass', f: 300, f2: 2600, glide: 0.5, q: 1, a: 0.12, g: 0.07, dest: B.veh });
    tone(t, 95, 0.35, { g: 0.08, f2: 55, dest: B.veh });
  } else { // turbo flutter as it lets go
    for (let i = 0; i < 8; i++) burst(t + i * 0.038, 0.03, { kind: 'white', ft: 'bandpass', f: 1150 - i * 45, q: 1.5, g: 0.05 * (1 - i / 9), dest: B.veh });
    burst(t, 0.35, { kind: 'white', ft: 'highpass', f: 3200, g: 0.02, dest: B.veh });
  }
}

// ───────────────────────── v2: rooms ─────────────────────────
// Room tone per kind, built when the player walks in and torn down after they leave. Outdoor layers go "behind glass".
let rev = null, revLive = false, revIdle = 0;
function revBuild() {
  const sr = ctx.sampleRate, n = Math.floor(sr * 2.6), b = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) { lp = lp * 0.55 + (Math.random() * 2 - 1) * 0.45; d[i] = lp * Math.exp(-(i / sr) * 2.6) * Math.min(1, i / (sr * 0.012)); }
  }
  rev = { conv: ctx.createConvolver(), inG: gn(1), out: gn(0) };
  rev.conv.buffer = b; chain(rev.inG, rev.conv, rev.out, mix); B.room.connect(rev.inG); revLive = true;
}
function rtLoop(r, kind, g, ...nodes) { const s = nsrc(kind, true), gg = gn(g); chain(s, ...nodes, gg, r.out); s.start(0, Math.random() * 1.9); r.srcs.push(s); r.nodes.push(s, gg, ...nodes); return gg; }
function rtOsc(r, type, f, g, ...nodes) { const o = osc(type, f), gg = gn(g); chain(o, ...nodes, gg, r.out); o.start(); r.srcs.push(o); r.nodes.push(o, gg, ...nodes); return o; }
function rtLfo(r, f, depth, param) { const o = osc('sine', f), g = gn(depth); chain(o, g); g.connect(param); o.start(); r.srcs.push(o); r.nodes.push(o, g); }
function newRunner(def, dest) {
  const t = ctx.currentTime, bus = gn(1), inp = gn(1); chain(inp, bus, dest);
  const L = pan(-0.3), Rr = pan(0.3); L.connect(inp); Rr.connect(inp);
  const R = { def, bus, in: inp, Lt: L, Rt: Rr, keep: [bus, inp, L, Rr], srcs: [], step: 0, nextT: t + 0.15, sd: 60 / def.bpm / def.div, spb: def.div * 4, seed: (Math.random() * 1e6) | 0, lr: null };
  try { def.setup(R); } catch (e) { console.error('[audio room music]', e); }
  return R;
}
// in-room music (original): konbini PA tune, arcade attract loop, boutique beat, late bar jazz
const KONBINI_DEF = {
  key: 7, bpm: 116, div: 4, swing: 0.5,
  song(bar) { return [[[0, 'maj7']], [[5, 'maj7']], [[9, 'm7']], [[2, 'm7'], [7, '7']]][bar % 4]; },
  setup(R) { R.scale = buildScale(this.key, 72, 91); R.li = 6; },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, ch = chordAt(R, bar, i), two = this.song(bar).length > 1;
    if (i % 4 === 2) hat(t, 0.012, R.Rt);
    if (i === 0 || i === 8) bassNote(t, bassDeg(R, bar, i, i ? '5' : 'R') + 12, sd * 3.5, 0.11, D, 'sine');
    if (i === 0 || (i === 8 && two)) pad(t, voicing(this.key, ch, 60, 76), sd * (two ? 8 : 16), 0.01, D, 1800);
    if (i === 0 && bar % 2 === 0) { const ph = (bar >> 1) % 2; R.lr = rng(R.seed + ph * 17); R.li = 6 + ph; } // repeats every 4 bars
    const rh = bar % 2 === 0 ? [0, 2, 4, 6, 10, 12] : [0, 4, 6, 8, 12];
    if (R.lr && rh.includes(i)) lead(t, leadPick(R, ch, i % 4 === 0, R.lr), sd * 1.8, 0.03, D, 'bell');
  },
};
const ARCADE_DEF = {
  key: 0, bpm: 148, div: 4, swing: 0.5,
  song(bar) { return [[[0, 'maj7']], [[9, 'm7']], [[5, 'maj7']], [[7, '7']]][bar % 4]; },
  setup(R) { R.scale = buildScale(0, 72, 96); R.li = 7; },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, ch = chordAt(R, bar, i);
    if (bar % 16 >= 14) return; // the attract loop rests, then starts over
    const pcs = Q[ch[1]], root = this.key + ch[0] + 60;
    tone(t, mf(root + pcs[i % 4] + 12), sd * 0.8, { type: 'square', g: 0.006, lp: 3200, dest: R.Lt });
    if (i % 4 === 0) tone(t, mf(bassRoot(this.key, ch) + 24), sd * 2.5, { type: 'triangle', g: 0.05, dest: D });
    if (i % 4 === 2) burst(t, 0.02, { kind: 'white', ft: 'highpass', f: 6000, g: 0.008, dest: R.Rt });
    if (i === 4 || i === 12) burst(t, 0.06, { kind: 'white', ft: 'bandpass', f: 1800, q: 0.8, g: 0.02, dest: D });
    if (i === 0 && bar % 4 === 0) { R.lr = rng(R.seed + ((bar >> 2) % 2) * 5); R.li = 7; }
    if (R.lr && (i % 4 === 0 || (i % 4 === 3 && R.lr() < 0.5))) tone(t, mf(leadPick(R, ch, i % 4 === 0, R.lr)), sd * 1.6, { type: 'square', g: 0.012, lp: 2600, dest: R.Rt });
  },
};
const CLOTH_DEF = {
  key: 10, bpm: 84, div: 4, swing: 0.56,
  song(bar) { return [[[2, 'm9']], [[7, 'sus']], [[0, 'maj7']], [[5, 'maj7']]][bar % 4]; },
  setup(R) { R.scale = buildScale(this.key, 62, 84); R.li = 5; },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, ch = chordAt(R, bar, i);
    if (i === 0 || i === 10) kick(t, 0.26, D, 105, 44, 0.34);
    if (i === 4 || i === 12) snare(t + 0.01, 0.045, D, 1300, 0.2, 165);
    if (i % 2 === 0) hat(t, i % 4 === 0 ? 0.014 : 0.009, R.Rt);
    if (i === 0) bassNote(t, bassDeg(R, bar, i, 'R'), sd * 7, 0.2, D, 'sine');
    if (i === 10) bassNote(t, bassDeg(R, bar, i, '5'), sd * 4, 0.16, D, 'sine');
    if (i === 0) voicing(this.key, ch, 55, 72).forEach((n, k) => rhodes(t + k * 0.02, n, sd * 14, 0.026, R.Lt));
    if (i === 0 && bar % 4 === 0) pad(t, voicing(this.key, ch, 62, 79), sd * 60, 0.008, D, 1100);
  },
};
const BAR_DEF = {
  key: 3, bpm: 100, div: 2, swing: 0.66,
  song(bar) { return [[[2, 'm7']], [[7, '7']], [[0, 'maj7']], [[9, '7b9']], [[2, 'm7']], [[7, '7']], [[4, 'm7'], [9, '7']], [[2, 'm7'], [7, '7']]][bar % 8]; },
  setup(R) { R.bassPrev = 40; },
  play(R, bar, i, t) {
    const D = R.in, sd = R.sd, beat = i >> 1;
    // brushes: a stir on every beat, a slap on 2 and 4, feathered kick
    if (i % 2 === 0) brush(t, beat % 2 ? 0.03 : 0.018, R.Rt, beat % 2 ? 0.16 : 0.3);
    else if (Math.random() < 0.5) brush(t, 0.01, R.Rt, 0.08);
    if (i % 2 === 0) kick(t, 0.045, D, 75, 48, 0.14);
    if (i % 2 === 0) { // walking bass
      const two = this.song(bar).length > 1, ch = chordAt(R, bar, i), q = Q[ch[1]], root = mod12(this.key + ch[0]);
      let n;
      if (beat === 0 || (two && beat === 2)) n = nearPc(root, R.bassPrev, 31, 50);
      else if (beat === 3 || (two && beat === 1)) { const nx = nextChord(R, bar, i); n = nearPc(mod12(this.key + nx[0]), R.bassPrev, 31, 50) + (Math.random() < 0.6 ? -1 : 1); }
      else n = nearPc(mod12(root + q[1 + Math.floor(Math.random() * 3)]), R.bassPrev + (Math.random() < 0.5 ? 2 : -2), 31, 50);
      R.bassPrev = n; bassNote(t, n, sd * 1.8, 0.22, D, 'upright');
    }
    const ch = chordAt(R, bar, i); // a few piano voicings
    if (i === 0) R.comp = [[0], [1, 5], [3], [2, 6], []][Math.floor(Math.random() * 5)];
    if (R.comp && R.comp.includes(i)) voicing(this.key, ch, 52, 69).forEach((n, k) => rhodes(t + k * 0.012, n, sd * 1.6, 0.03, R.Lt));
  },
};
// round 3 room music (original): a karaoke song through the wall, the drugstore jingle, the electronics demo loop,
// a music-box tune in the cat café
/** An amateur singer heard through a wall: sawtooth, a vowel formant, late vibrato, a little off pitch. */
function sing(t, n, dur, g, dest) {
  const f = mf(n), s = osc('sawtooth', f), F = flt('bandpass', 750, 1.4), a = gn(0), lfo = osc('sine', 5.3), lg = gn(0);
  s.detune.value = rnd(-30, 30);
  lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.012, t + Math.min(0.3, dur));
  chain(lfo, lg); lg.connect(s.frequency); chain(s, F, a, dest);
  const end = env(a.gain, t, g, 0.04, dur * 0.6, dur * 0.4 + 0.08);
  s.start(t); lfo.start(t); s.stop(end + 0.05); lfo.stop(end + 0.05); done([s, lfo], [s, F, a, lfo, lg]);
}
const KWALL_DEF = {
  key: 5, bpm: 122, div: 2, swing: 0.5,
  song(bar) { return [[[0, 'maj7']], [[7, '7']], [[9, 'm7']], [[4, 'm7']], [[5, 'maj7']], [[0, 'maj7']], [[5, 'maj7']], [[7, '7']]][bar % 8]; },
  setup(R) { R.scale = buildScale(this.key, 57, 74); R.li = 5; },
  play(R, bar, i, t) {
    const D = R.in, ch = chordAt(R, bar, i);
    if (bar % 24 >= 22) return; // between songs
    if (i % 2 === 0) kick(t, 0.24, D, 110, 46, 0.28);
    if (i % 4 === 2) snare(t, 0.07, D, 900, 0.12, 170);
    if (i % 2 === 1) bassNote(t, bassRoot(this.key, ch) + 12, R.sd * 0.9, 0.18, D, 'sine');
    if (i === 0 && bar % 2 === 0) { R.lr = rng(R.seed + ((bar >> 1) % 4) * 11); R.li = 5; }
    if (R.lr && (i % 2 === 0 || R.lr() < 0.3) && bar % 8 < 7) sing(t, leadPick(R, ch, i % 4 === 0, R.lr), R.sd * (R.lr() < 0.4 ? 3 : 1.6), 0.09, D);
  },
};
const PHARM_MEL = [[62, 64, 66, 69, null, 66, 69, null], [71, null, 69, 66, 64, null, 66, null], [62, 64, 66, 69, null, 71, 74, null], [73, null, 71, 69, 71, null, null, null]];
const PHARM_DEF = {
  key: 2, bpm: 128, div: 2, swing: 0.5,
  song(bar) { return [[[0, 'maj7']], [[7, '6']], [[0, 'maj7']], [[9, '7']]][bar % 4]; },
  setup() {},
  play(R, bar, i, t) {
    const D = R.in, ch = chordAt(R, bar, i);
    if (bar % 12 >= 8) { if (i === 0) pad(t, voicing(this.key, ch, 62, 76), R.sd * 7, 0.008, D, 1600); return; } // jingle twice, then a soft rest
    const n = PHARM_MEL[bar % 4][i];
    if (n) lead(t, n + 12, R.sd * 1.5, 0.035, D, 'bell');
    if (i % 2 === 0) bassNote(t, bassRoot(this.key, ch) + 24, R.sd * 1.4, 0.07, D, 'sine');
    if (i % 2 === 1) hat(t, 0.008, R.Rt);
    if (i === 0) voicing(this.key, ch, 60, 74).forEach(m => lead(t, m, R.sd * 3, 0.012, R.Lt, 'vibes'));
  },
};
const ELEC_DEF = {
  key: 9, bpm: 124, div: 4, swing: 0.5,
  song(bar) { return [[[0, 'm7']], [[8, 'maj7']], [[3, 'maj7']], [[10, '7']]][bar % 4]; },
  setup(R) { R.scale = buildScale(0, 69, 88); },
  play(R, bar, i, t) {
    const D = R.in, ch = chordAt(R, bar, i), root = this.key + ch[0];
    if (i % 4 === 0) kick(t, 0.28, D, 140, 45, 0.25, 0.2);
    if (i % 8 === 4) clap(t, 0.04, D);
    if (i % 4 === 2) hat(t, 0.016, R.Rt, 0.2);
    if (i % 4 === 2) bassNote(t, bassRoot(this.key, ch) + 12, R.sd * 1.5, 0.12, D, 'funk');
    if (i === 0 || i === 6 || i === 12) pad(t, voicing(this.key, ch, 60, 76), R.sd * 1.4, 0.012, D, 2600);
    const pcs = Q[ch[1]]; tone(t, mf(root + 60 + pcs[(i + (bar % 2)) % 4] + (i >= 8 ? 12 : 0)), R.sd * 0.8, { type: 'square', g: 0.005, lp: 3800, dest: R.Lt });
  },
};
const CAT_DEF = {
  key: 5, bpm: 72, div: 2, swing: 0.58,
  song(bar) { return [[[0, 'maj7']], [[2, 'm7']], [[9, 'm7']], [[7, 'sus']]][bar % 4]; },
  setup(R) { R.scale = buildScale(this.key, 72, 91); R.li = 6; },
  play(R, bar, i, t) {
    const D = R.in, ch = chordAt(R, bar, i);
    if (i === 0) voicing(this.key, ch, 57, 72).forEach((n, k) => rhodes(t + k * 0.03, n, R.sd * 7, 0.016, R.Lt));
    if (i === 0 || i === 4) bassNote(t, bassRoot(this.key, ch) + 12, R.sd * 3.5, 0.08, D, 'sine');
    if (i === 0 && bar % 2 === 0) { R.lr = rng(R.seed + ((bar >> 1) % 2) * 7); R.li = 6; }
    if (R.lr && (i % 2 === 0 || R.lr() < 0.25)) lead(t, leadPick(R, ch, i % 2 === 0, R.lr), R.sd * 2, 0.018, D, 'bell');
  },
};
function meow(t, dest, g = 0.012) {
  const f = rnd(480, 620), s = osc('sawtooth', f), F = flt('bandpass', 1500, 2.2), a = gn(0);
  s.frequency.setValueAtTime(f, t); s.frequency.linearRampToValueAtTime(f * 1.45, t + 0.18); s.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.5);
  F.frequency.setValueAtTime(2200, t); F.frequency.linearRampToValueAtTime(1100, t + 0.25); F.frequency.linearRampToValueAtTime(700, t + 0.5);
  chain(s, F, a, dest); const end = env(a.gain, t, g, 0.05, 0.2, 0.3);
  s.start(t); s.stop(end + 0.03); done([s], [s, F, a]);
}
function creak(t, dest, g = 0.005) {
  const f = rnd(140, 220); tone(t, f, 0.35, { type: 'triangle', g, f2: f * 0.85, a: 0.06, lp: 900, dest });
  burst(t, 0.3, { kind: 'pink', ft: 'bandpass', f: rnd(400, 700), q: 3, a: 0.05, g: g * 0.8, dest });
}
/** Wind on tall glass + the city far below, shared by the tower decks. k = how exposed (top deck stronger). */
function deckAir(r, k) {
  const wf = flt('bandpass', 560, 0.9), wg = rtLoop(r, 'pink', 0.028 * k, wf); rtLfo(r, 0.06, 220, wf.frequency); rtLfo(r, 0.09, 0.012 * k, wg.gain);
  const sf = flt('bandpass', 2100 * (0.8 + 0.3 * k), 16); rtLoop(r, 'white', 0.006 * k, sf); rtLfo(r, 0.04, 260, sf.frequency); // whistle at a seal
  rtLoop(r, 'brown', 0.045 / k, flt('lowpass', 150, 0.7)); rtLoop(r, 'pink', 0.01 / k, flt('bandpass', 400, 0.5)); // the city, far below
}
function rPans(r) { if (!r.pans) { r.pans = [pan(-0.7), pan(0.05), pan(0.7)]; for (const p of r.pans) { p.connect(r.out); r.nodes.push(p); } } return r.pans[Math.floor(Math.random() * 3)]; }
// builders: r = {out, srcs, nodes, R, tick, nx...}; all levels are absolute (out fades 0 → 1)
const ROOMK = {
  konbini: { wet: 0.1, lp: 700, thru: 0.32, build(r) {
    rtOsc(r, 'sine', 120, 0.01); rtOsc(r, 'sine', 240, 0.0035);
    rtLoop(r, 'pink', 0.022, flt('lowpass', 220, 0.7)); rtLoop(r, 'white', 0.0016, flt('bandpass', 6500, 0.6));
    const pa = flt('bandpass', 1500, 0.35), pg = gn(0.55); chain(pa, pg, r.out); r.nodes.push(pa, pg);
    r.R = newRunner(KONBINI_DEF, pa); r.nx = rnd(4, 9);
    r.tick = (r, dt, t) => { if ((r.nx -= dt) <= 0) { r.nx = rnd(8, 20); tone(t, 2900, 0.08, { g: 0.01, hold: 0.04, dest: rPans(r) }); } }; // till scanner
  } },
  arcade: { wet: 0.13, lp: 650, thru: 0.3, build(r) {
    rtLoop(r, 'brown', 0.035, flt('lowpass', 280, 0.7)); rtLoop(r, 'pink', 0.006, flt('bandpass', 2200, 0.5)); rtOsc(r, 'square', 60, 0.004, flt('lowpass', 200));
    const lp = flt('lowpass', 4500, 0.6), g = gn(0.5); chain(lp, g, r.out); r.nodes.push(lp, g);
    r.R = newRunner(ARCADE_DEF, lp);
    r.tick = (r, dt, t) => { // other machines: bleeps, coins, zaps, little fanfares
      if (Math.random() >= dt * 6) return;
      const d = rPans(r), u = Math.random();
      if (u < 0.68) tone(t, rnd(500, 2600), rnd(0.03, 0.09), { type: 'square', g: rnd(0.004, 0.008), lp: 3500, dest: d });
      else if (u < 0.8) { tone(t, 2637, 0.07, { type: 'triangle', g: 0.012, dest: d }); tone(t + 0.07, 3951, 0.25, { type: 'triangle', g: 0.012, dest: d }); }
      else if (u < 0.92) tone(t, 1800, 0.15, { type: 'square', f2: 300, g: 0.006, lp: 3000, dest: d });
      else { const b = 72 + Math.floor(Math.random() * 7); [0, 4, 7, 12, 16].forEach((k, j) => tone(t + j * 0.05, mf(b + k), 0.06, { type: 'square', g: 0.006, lp: 3000, dest: d })); }
    };
  } },
  ramen: { wet: 0.08, lp: 700, thru: 0.32, build(r) {
    const sim = rtLoop(r, 'brown', 0.028, flt('bandpass', 450, 0.6)); rtLfo(r, 0.3, 0.008, sim.gain);
    rtLoop(r, 'pink', 0.03, flt('lowpass', 650, 0.7)); rtOsc(r, 'sine', 92, 0.005); rtOsc(r, 'sine', 184, 0.002); // extractor fan
    r.nx = rnd(3, 8);
    r.tick = (r, dt, t) => {
      if (Math.random() < dt * 7) { const f = rnd(250, 650); tone(t, f, rnd(0.02, 0.05), { g: rnd(0.004, 0.009), f2: f * 1.6, dest: r.out }); } // bubbles
      if ((r.nx -= dt) <= 0) { // a ladle now and then
        r.nx = rnd(5, 12); const d = rPans(r);
        tone(t, 1900, 0.25, { type: 'triangle', g: 0.012, dest: d }); tone(t, 3150, 0.18, { g: 0.006, dest: d });
        burst(t + 0.12, 0.35, { kind: 'pink', ft: 'bandpass', f: 1300, q: 0.8, a: 0.05, g: 0.02, dest: d });
      }
    };
  } },
  clothing: { wet: 0.14, lp: 650, thru: 0.3, build(r) {
    rtLoop(r, 'pink', 0.01, flt('lowpass', 400, 0.7));
    const lp = flt('lowpass', 2600, 0.6), g = gn(0.3); chain(lp, g, r.out); r.nodes.push(lp, g);
    r.R = newRunner(CLOTH_DEF, lp);
  } },
  bar: { wet: 0.1, lp: 550, thru: 0.28, build(r) {
    rtLoop(r, 'brown', 0.014, flt('lowpass', 330, 0.7));
    const g = gn(0.36); g.connect(r.out); r.nodes.push(g);
    r.R = newRunner(BAR_DEF, g); r.nx = rnd(6, 14);
    r.tick = (r, dt, t) => { if ((r.nx -= dt) <= 0) { r.nx = rnd(8, 20); const d = rPans(r); tone(t, 2400, 0.12, { g: 0.006, dest: d }); tone(t + 0.004, 3900, 0.09, { g: 0.004, dest: d }); } };
  } },
  apartment: { wet: 0.05, lp: 500, thru: 0.25, build(r) {
    rtOsc(r, 'sine', 100, 0.0025);
    r.rainG = rtLoop(r, 'pink', 0.006, flt('bandpass', 1600, 0.5)); r.nx = 1; r.tock = 0;
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx += 1; r.tock ^= 1; tone(t, r.tock ? 2100 : 2600, 0.02, { type: 'triangle', g: 0.006, dest: r.out }); burst(t, 0.01, { kind: 'white', ft: 'highpass', f: 4000, g: 0.004, dest: r.out }); }
      const rain = clamp(G.env.rain || 0, 0, 1); to(r.rainG.gain, 0.004 + 0.03 * rain, 0.5); // rain on the window
      if (Math.random() < dt * rain * 6) burst(t, rnd(0.01, 0.03), { kind: 'white', ft: 'bandpass', f: rnd(1500, 3500), q: 1.5, g: rnd(0.004, 0.012), dest: rPans(r) });
    };
  } },
  dealer: { wet: 0.25, lp: 650, thru: 0.3, build(r) {
    const f = flt('bandpass', 3200, 0.3); rtLoop(r, 'pink', 0.007, f); rtLfo(r, 0.05, 600, f.frequency);
    rtOsc(r, 'sine', 110, 0.004); rtOsc(r, 'sine', 165, 0.002); rtLoop(r, 'brown', 0.012, flt('lowpass', 200, 0.7));
  } },
  lobby: { wet: 0.55, lp: 550, thru: 0.28, build(r) {
    rtLoop(r, 'pink', 0.014, flt('lowpass', 260, 0.7)); rtLoop(r, 'pink', 0.002, flt('bandpass', 4000, 0.4));
    r.wetOnly = gn(0.6); r.wetOnly.connect(rev.inG); r.nodes.push(r.wetOnly); r.nx = rnd(1, 4); r.steps = 0; r.lift = rnd(20, 40);
    r.tick = (r, dt, t) => { // someone's heels far across the hall; a lift chime now and then
      if ((r.nx -= dt) <= 0) {
        if (r.steps <= 0) { r.steps = 6 + Math.floor(Math.random() * 7); r.nx = rnd(4, 10); return; }
        r.steps--; r.nx = rnd(0.48, 0.58);
        tone(t, 3000, 0.015, { type: 'triangle', g: 0.004, dest: r.wetOnly }); burst(t, 0.02, { kind: 'white', ft: 'bandpass', f: 2500, q: 1, g: 0.004, dest: r.wetOnly });
      }
      if ((r.lift -= dt) <= 0) { r.lift = rnd(30, 50); bell(t, 84, 1.2, 0.01, r.out); bell(t, 84, 1.2, 0.012, r.wetOnly); }
    };
  } },
  skydeck: { wet: 0.3, lp: 380, thru: 0.22, build(r) {
    const wf = flt('bandpass', 600, 0.9), wg = rtLoop(r, 'pink', 0.022, wf); rtLfo(r, 0.07, 250, wf.frequency); rtLfo(r, 0.11, 0.01, wg.gain); // wind on glass
    const sf = flt('bandpass', 2300, 14); rtLoop(r, 'white', 0.0035, sf); rtLfo(r, 0.05, 300, sf.frequency);
    rtLoop(r, 'brown', 0.04, flt('lowpass', 170, 0.7)); rtLoop(r, 'pink', 0.008, flt('bandpass', 420, 0.5)); // the city far below
    r.nx = rnd(4, 10);
    r.tick = (r, dt, t) => { if ((r.nx -= dt) <= 0) { r.nx = rnd(6, 14); const d = rPans(r), f0 = rnd(380, 460); for (const f of [f0, f0 * 1.25]) tone(t, f, 0.1, { type: 'square', g: 0.004, hold: 0.3, lp: 500, dest: d }); } };
  } },
  // ── round 3 rooms ──
  sento: { wet: 0.5, lp: 500, thru: 0.24, build(r) { // water pouring into the big bath, tiles that answer every sound
    const wf = flt('bandpass', 1400, 0.45), wg = rtLoop(r, 'pink', 0.018, wf); rtLfo(r, 0.13, 0.005, wg.gain); rtLfo(r, 0.07, 280, wf.frequency);
    rtLoop(r, 'white', 0.003, flt('highpass', 5000, 0.5)); rtLoop(r, 'brown', 0.028, flt('lowpass', 160, 0.7)); rtOsc(r, 'sine', 60, 0.003); // boiler
    r.wetOnly = gn(0.8); r.wetOnly.connect(rev.inG); r.nodes.push(r.wetOnly); r.nb = rnd(5, 12); r.nx = rnd(6, 12);
    r.tick = (r, dt, t) => {
      if (Math.random() < dt * 1.5) { const f = rnd(900, 2000); tone(t, f, rnd(0.04, 0.09), { g: rnd(0.004, 0.009), f2: f * rnd(1.3, 1.8), dest: Math.random() < 0.5 ? r.wetOnly : rPans(r) }); } // drips
      if ((r.nb -= dt) <= 0) { r.nb = rnd(10, 22); const d = rPans(r); // a wooden bowl set down on tile
        tone(t, 330, 0.18, { type: 'triangle', g: 0.018, dest: d }); tone(t, 760, 0.1, { type: 'triangle', g: 0.007, dest: d });
        tone(t, 330, 0.3, { type: 'triangle', g: 0.025, dest: r.wetOnly }); burst(t, 0.05, { kind: 'brown', ft: 'lowpass', f: 600, g: 0.025, dest: r.wetOnly }); }
      if ((r.nx -= dt) <= 0) { r.nx = rnd(6, 14); burst(t, rnd(0.5, 0.9), { kind: 'pink', ft: 'bandpass', f: rnd(500, 900), q: 0.7, a: 0.2, g: 0.018, dest: r.wetOnly }); } // someone eases into the water
    };
  } },
  karaoke: { wet: 0.08, lp: 480, thru: 0.26, build(r) { // other booths: thumping bass and somebody's brave vocal through the walls
    rtLoop(r, 'brown', 0.018, flt('lowpass', 240, 0.7)); rtOsc(r, 'sine', 100, 0.002);
    const wall = flt('lowpass', 430, 0.9), wg = gn(0.12); chain(wall, wg, r.out); r.nodes.push(wall, wg);
    r.wall = wall; r.R = newRunner(KWALL_DEF, wall); r.nx = rnd(12, 25);
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx = rnd(15, 32); burst(t, 0.9, { kind: 'pink', ft: 'bandpass', f: 800, q: 0.6, a: 0.12, hold: 0.3, g: 0.05, dest: r.wall }); } // a booth cheers
      to(r.out.gain, KCLK.playing ? 0.3 : 1, 0.3); // our own song in front
    };
  } },
  catcafe: { wet: 0.05, lp: 600, thru: 0.28, build(r) { // purring, a music box, cups
    const s = nsrc('brown', true), hp = flt('highpass', 45, 0.7), f = flt('lowpass', 210, 1.2), am = gn(0.5), sw = gn(0.006);
    chain(s, hp, f, am, sw, r.out); r.nodes.push(hp); s.start(0, Math.random()); r.srcs.push(s); r.nodes.push(s, f, am, sw);
    rtLfo(r, 23, 0.5, am.gain); rtLfo(r, 0.42, 0.004, sw.gain);
    const lp = flt('lowpass', 3000, 0.6), g = gn(0.3); chain(lp, g, r.out); r.nodes.push(lp, g);
    r.R = newRunner(CAT_DEF, lp); r.nx = rnd(8, 18); r.nc = rnd(4, 10);
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx = rnd(14, 30); meow(t, rPans(r)); }
      if ((r.nc -= dt) <= 0) { r.nc = rnd(6, 14); const d = rPans(r); tone(t, 2650, 0.25, { g: 0.006, dest: d }); tone(t, 4100, 0.15, { g: 0.003, dest: d }); }
    };
  } },
  gym: { wet: 0.14, lp: 600, thru: 0.3, build(r) { // the heavy bag in combinations, a skipping rope, the round bell
    rtLoop(r, 'pink', 0.012, flt('lowpass', 350, 0.7)); rtOsc(r, 'sine', 120, 0.003);
    r.bag = pan(-0.4); r.bag.connect(r.out); r.nodes.push(r.bag);
    r.nx = rnd(1, 3); r.combo = 0; r.bell = rnd(20, 45); r.rope = rnd(4, 10); r.ropeOn = 0;
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) {
        if (r.combo <= 0) { r.combo = 2 + Math.floor(Math.random() * 4); r.nx = rnd(1.5, 4); return; }
        r.combo--; r.nx = rnd(0.17, 0.3);
        tone(t, 78, 0.15, { g: 0.05, f2: 46, dest: r.bag }); burst(t, 0.1, { kind: 'brown', ft: 'lowpass', f: 420, g: 0.07, dest: r.bag });
        tone(t + 0.06, 2500, 0.05, { g: 0.002, dest: r.bag }); // its chain
      }
      if (r.ropeOn > 0) { r.ropeOn -= dt; if ((r.rope -= dt) <= 0) { r.rope = 0.36; burst(t, 0.015, { kind: 'white', ft: 'highpass', f: 3000, g: 0.007, dest: r.out }); tone(t + 0.02, 90, 0.03, { g: 0.01, dest: r.out }); } }
      else if ((r.rope -= dt) <= 0) { r.ropeOn = rnd(5, 9); r.rope = 0; }
      if ((r.bell -= dt) <= 0) { r.bell = rnd(45, 80); const d = rPans(r); for (let i = 0; i < 3; i++) bell(t + i * 0.3, 91, 1.0, 0.012, d); }
    };
  } },
  sushi: { wet: 0.07, lp: 650, thru: 0.3, build(r) { // the belt's motor and joints, plates, the chef's knife, tea
    rtOsc(r, 'sine', 50, 0.006); rtOsc(r, 'sine', 100, 0.004); rtOsc(r, 'triangle', 150, 0.002, flt('lowpass', 300));
    rtLoop(r, 'white', 0.003, flt('bandpass', 820, 6)); rtLoop(r, 'pink', 0.012, flt('lowpass', 500, 0.7));
    r.nj = 0.8; r.np = rnd(2, 5); r.nk = rnd(5, 10); r.taps = 0; r.nt = rnd(15, 30);
    r.tick = (r, dt, t) => {
      if ((r.nj -= dt) <= 0) { r.nj = 0.8; burst(t, 0.012, { kind: 'white', ft: 'bandpass', f: 1800, q: 2, g: 0.005, dest: r.out }); tone(t, 900, 0.02, { type: 'triangle', g: 0.0025, dest: r.out }); }
      if ((r.np -= dt) <= 0) { r.np = rnd(3, 8); const d = rPans(r); tone(t, 2900, 0.15, { g: 0.005, dest: d }); tone(t, 4300, 0.1, { g: 0.003, dest: d }); }
      if ((r.nk -= dt) <= 0) {
        if (r.taps <= 0) { r.taps = 4 + Math.floor(Math.random() * 5); r.nk = rnd(6, 14); return; }
        r.taps--; r.nk = 0.11; tone(t, 1150, 0.015, { type: 'triangle', g: 0.006, dest: r.out }); burst(t, 0.02, { kind: 'brown', ft: 'lowpass', f: 700, g: 0.012, dest: r.out });
      }
      if ((r.nt -= dt) <= 0) { r.nt = rnd(20, 40); burst(t, 1.0, { kind: 'pink', ft: 'bandpass', f: 1100, f2: 1700, glide: 1, q: 1.2, a: 0.1, g: 0.008, dest: rPans(r) }); }
    };
  } },
  pharmacy: { wet: 0.08, lp: 700, thru: 0.32, build(r) { // bright tube light and the shop's own jingle on the ceiling speakers
    rtOsc(r, 'sine', 120, 0.006); rtLoop(r, 'white', 0.0014, flt('bandpass', 7000, 0.6)); rtLoop(r, 'pink', 0.012, flt('lowpass', 260, 0.7));
    const pa = flt('bandpass', 1700, 0.4), pg = gn(0.5); chain(pa, pg, r.out); r.nodes.push(pa, pg);
    r.R = newRunner(PHARM_DEF, pa);
  } },
  electronics: { wet: 0.1, lp: 650, thru: 0.3, build(r) { // a wall of demo TVs looping the same track, gadgets beeping
    rtLoop(r, 'pink', 0.01, flt('lowpass', 320, 0.7));
    const tv = flt('bandpass', 2000, 0.45), tl = flt('lowpass', 5200, 0.6), g = gn(0.3); chain(tv, tl, g, r.out); r.nodes.push(tv, tl, g);
    r.R = newRunner(ELEC_DEF, tv); r.nx = rnd(2, 5);
    r.tick = (r, dt, t) => { if ((r.nx -= dt) <= 0) { r.nx = rnd(3, 9); const d = rPans(r), f = rnd(1800, 4200), n = 1 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) tone(t + i * 0.12, f, 0.05, { type: 'square', g: 0.003, lp: 5000, dest: d }); } };
  } },
  books: { wet: 0.06, lp: 450, thru: 0.22, build(r) { // the hush: air, a page now and then, a floorboard
    rtLoop(r, 'pink', 0.006, flt('lowpass', 280, 0.7)); rtLoop(r, 'white', 0.0008, flt('bandpass', 4500, 0.5));
    r.nx = rnd(2, 6); r.nc = rnd(12, 25);
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx = rnd(3, 9); const d = rPans(r), two = Math.random() < 0.3;
        burst(t, 0.16, { kind: 'pink', ft: 'bandpass', f: 2600, f2: 1300, glide: 0.18, q: 0.9, a: 0.04, g: 0.008, dest: d });
        if (two) burst(t + 0.35, 0.14, { kind: 'pink', ft: 'bandpass', f: 2400, f2: 1400, glide: 0.15, q: 0.9, a: 0.03, g: 0.006, dest: d }); }
      if ((r.nc -= dt) <= 0) { r.nc = rnd(15, 35); creak(t, rPans(r), 0.004); }
    };
  } },
  hotel: { wet: 0.06, lp: 450, thru: 0.22, build(r) { // ventilation, the capsule row's hum, a soft snore two pods down
    rtLoop(r, 'brown', 0.032, flt('lowpass', 180, 0.7)); rtLoop(r, 'pink', 0.006, flt('bandpass', 1200, 0.5));
    rtOsc(r, 'sine', 50, 0.004); rtOsc(r, 'sine', 100, 0.002); r.nx = rnd(4, 9); r.nl = rnd(20, 40);
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx = rnd(7, 15); const d = rPans(r);
        burst(t, 0.7, { kind: 'brown', ft: 'bandpass', f: 260, q: 2, a: 0.6, g: 0.02, dest: d });
        burst(t + 1.5, 0.6, { kind: 'pink', ft: 'bandpass', f: 1000, q: 0.8, a: 0.4, g: 0.004, dest: d }); }
      if ((r.nl -= dt) <= 0) { r.nl = rnd(25, 50); const d = rPans(r); tone(t, 1900, 0.03, { type: 'triangle', g: 0.006, dest: d }); burst(t + 0.05, 0.06, { kind: 'brown', ft: 'lowpass', f: 500, g: 0.015, dest: d }); }
    };
  } },
  dojo: { wet: 0.28, lp: 450, thru: 0.22, build(r) { // wood and silence
    rtLoop(r, 'pink', 0.004, flt('lowpass', 250, 0.7));
    r.wetOnly = gn(0.6); r.wetOnly.connect(rev.inG); r.nodes.push(r.wetOnly); r.nx = rnd(6, 14); r.nc = rnd(4, 10);
    r.tick = (r, dt, t) => {
      if ((r.nx -= dt) <= 0) { r.nx = rnd(9, 20); const d = rPans(r); // two practice swords meet, far side of the floor
        for (const [dt0, f] of [[0, 1050], [0.22, 1380]]) { tone(t + dt0, f, 0.05, { type: 'triangle', g: 0.01, dest: d }); tone(t + dt0, f, 0.08, { type: 'triangle', g: 0.008, dest: r.wetOnly }); } }
      if ((r.nc -= dt) <= 0) { r.nc = rnd(8, 18); creak(t, rPans(r), 0.005); }
    };
  } },
  towerlobby: { wet: 0.5, lp: 550, thru: 0.3, build(r) { // a big bright hall: visitors' murmur, PA announcements, lift chimes
    const mf_ = flt('bandpass', 520, 0.6), mg = rtLoop(r, 'pink', 0.024, mf_); rtLfo(r, 0.2, 0.007, mg.gain);
    rtLoop(r, 'pink', 0.012, flt('lowpass', 240, 0.7));
    r.wetOnly = gn(0.6); r.wetOnly.connect(rev.inG); r.pa = flt('bandpass', 1500, 0.5); r.pa.connect(r.out); r.nodes.push(r.wetOnly, r.pa);
    r.na = rnd(2, 5); r.lift = rnd(12, 25);
    r.tick = (r, dt, t) => {
      if ((r.na -= dt) <= 0) { r.na = rnd(40, 65); fxAnnounce(r, t); }
      if ((r.lift -= dt) <= 0) { r.lift = rnd(20, 40); bell(t, 88, 1.0, 0.01, r.out); bell(t, 88, 1.0, 0.012, r.wetOnly); }
    };
  } },
  towerdeck: { wet: 0.3, lp: 360, thru: 0.2, build(r) { // 150 m up: wind behind the glass, the city far below, a lift now and then
    deckAir(r, 1);
    const mg = rtLoop(r, 'pink', 0.006, flt('bandpass', 560, 0.6)); rtLfo(r, 0.15, 0.002, mg.gain); // visitors
    r.lift = rnd(15, 30); r.nc = rnd(10, 20); r.nh = rnd(6, 14);
    r.tick = (r, dt, t) => {
      if ((r.lift -= dt) <= 0) { r.lift = rnd(30, 55); const d = rPans(r); tone(t, 98, 0.4, { type: 'sawtooth', g: 0.006, a: 0.4, hold: 1.2, lp: 240, dest: d }); bell(t + 1.9, 84, 1.0, 0.012, d); }
      if ((r.nc -= dt) <= 0) { r.nc = rnd(14, 28); tone(t, rnd(60, 75), 1.4, { type: 'triangle', g: 0.008, f2: 55, a: 0.3, lp: 200, dest: r.out }); } // the steel settles
      if ((r.nh -= dt) <= 0) { r.nh = rnd(8, 16); const d = rPans(r), f0 = rnd(380, 460); for (const f of [f0, f0 * 1.25]) tone(t, f, 0.1, { type: 'square', g: 0.003, hold: 0.25, lp: 450, dest: d }); } // a horn, very far down
    };
  } },
  towertop: { wet: 0.22, lp: 300, thru: 0.16, build(r) { // 250 m: stronger wind, fewer people, the structure talking
    deckAir(r, 1.5); r.nc = rnd(6, 12); r.lift = rnd(25, 45);
    r.tick = (r, dt, t) => {
      if ((r.nc -= dt) <= 0) { r.nc = rnd(8, 18); tone(t, rnd(55, 70), 1.6, { type: 'triangle', g: 0.01, f2: 48, a: 0.3, lp: 180, dest: r.out }); creak(t + 0.4, rPans(r), 0.003); }
      if ((r.lift -= dt) <= 0) { r.lift = rnd(40, 70); bell(t, 84, 1.0, 0.01, rPans(r)); }
    };
  } },
  other: { wet: 0.12, lp: 650, thru: 0.3, build(r) { rtLoop(r, 'pink', 0.012, flt('lowpass', 300, 0.7)); } },
};
let roomCur = null, roomEv, roomPollT = 0, roomPolled = null, roomTimer = 0;
const inRoom = (r, p, m) => p.x > r.x0 - m && p.x < r.x1 + m && p.z > r.z0 - m && p.z < r.z1 + m;
function roomWanted(p, dt) {
  if (G.mode === 'title' || !p || !p.pos || p.inVehicle) return null;
  if ((roomPollT -= dt) <= 0) {
    roomPollT = 0.2;
    try { roomPolled = roomAt(p.pos.x, p.pos.z, p.pos.y ?? 0.15); } catch (_) { roomPolled = null; }
    if (roomEv && !inRoom(roomEv, p.pos, 1.5)) roomEv = roomPolled; // a stale 'room' event (teleport, respawn)
  }
  if (roomEv !== undefined) return roomEv;
  if (p.room !== undefined) return p.room;
  return roomPolled;
}
function roomPump() { try { if (roomCur && roomCur.R && ctx) pumpR(roomCur.R); } catch (e) { console.error('[audio room music]', e); if (roomCur) roomCur.R = null; } }
function roomStart(room) {
  const K = (Object.prototype.hasOwnProperty.call(ROOMK, room.kind) && ROOMK[room.kind]) || ROOMK.other; // unknown kinds: neutral tone
  if (!rev) revBuild(); else if (!revLive) { B.room.connect(rev.inG); revLive = true; }
  revIdle = 0;
  const r = { room, kind: room.kind, K, out: gn(0), srcs: [], nodes: [], R: null, tick: null, nx: 0 };
  r.out.connect(B.room); r.nodes.push(r.out);
  try { K.build(r); } catch (e) { console.error('[audio room]', e); }
  rampTo(r.out.gain, 1, 0.5);
  if (r.R && !roomTimer) roomTimer = setInterval(roomPump, 25);
  return r;
}
function roomStop(r, fade) {
  const R = r.R; r.R = null;
  try { rampTo(r.out.gain, 0, fade); const t = ctx.currentTime; for (const s of r.srcs) s.stop(t + fade + 0.05); } catch (_) { /* */ }
  setTimeout(() => { for (const n of r.nodes) { try { n.disconnect(); } catch (_) { /* */ } } if (R) for (const n of R.keep) { try { n.disconnect(); } catch (_) { /* */ } } }, (fade + 2.5) * 1000);
}
function roomUpdate(p, dt, pause) {
  const want = roomWanted(p, dt);
  if (want !== (roomCur ? roomCur.room : null)) {
    if (roomCur) roomStop(roomCur, 0.5);
    roomCur = want ? roomStart(want) : null;
  }
  const K = roomCur ? roomCur.K : null;
  to(B.outF.frequency, K ? K.lp : 20000, K ? 0.1 : 0.2);
  to(B.outG.gain, K ? K.thru : 1, 0.15);
  if (rev) {
    to(rev.out.gain, K ? K.wet : 0, 0.2);
    if (K) revIdle = 0; else if (revLive && (revIdle += dt) > 4) { try { B.room.disconnect(rev.inG); } catch (_) { /* */ } revLive = false; }
  }
  if (roomCur) { if (!pause && roomCur.tick) roomCur.tick(roomCur, dt, ctx.currentTime); if (roomCur.R) roomPump(); }
  if (roomTimer && !(roomCur && roomCur.R)) { clearInterval(roomTimer); roomTimer = 0; }
}
const CHIME = new Set(['konbini', 'arcade', 'ramen', 'clothing', 'bar', 'dealer', 'pharmacy', 'electronics', 'books', 'catcafe', 'sushi', 'karaoke', 'dojo', 'hotel']);
function fxSlide(room, open) {
  const n = room && room.door; if (!n) return;
  const out = spatial(n.x, n.z, 8, 50); if (!out) return;
  const t = ctx.currentTime;
  burst(t, 0.5, { kind: 'pink', ft: 'bandpass', f: open ? 450 : 1300, f2: open ? 1300 : 500, glide: 0.5, q: 0.9, a: 0.12, g: 0.075, dest: out });
  tone(t, 140, 0.5, { type: 'triangle', g: 0.008, a: 0.1, hold: 0.2, lp: 400, dest: out }); // door motor
  if (!open) burst(t + 0.55, 0.08, { kind: 'brown', ft: 'lowpass', f: 500, g: 0.08, dest: out });
  else if (CHIME.has(room.kind) && t - (room.__chime || -9) > 3) { room.__chime = t; bell(t + 0.08, 83, 0.9, 0.09, out); bell(t + 0.42, 78, 1.3, 0.09, out); }
}

// ───────────────────────── v2: police helicopter ─────────────────────────
let heli = null;
const hs = { on: false, x: 0, z: 0, y: 40, tx: 0, tz: 0, ty: 40, fresh: true };
function heliBuild() {
  heli = { g: gn(0), p: pan(0) }; chain(heli.g, heli.p, B.city);
  heli.chopF = flt('lowpass', 320, 0.9); heli.chopG = gn(0.55); loopNoise('brown', heli.chopF, heli.chopG, heli.g);
  heli.am = osc('square', 11.5); heli.amF = flt('lowpass', 45, 0.7); heli.amG = gn(0.5); chain(heli.am, heli.amF, heli.amG); heli.amG.connect(heli.chopG.gain);
  heli.thO = osc('sine', 72); heli.thG = gn(0.3); chain(heli.thO, heli.thG, heli.g); heli.thG.gain.value = 0.25; heli.amG.connect(heli.thG.gain); // blade thump
  heli.tO = osc('sine', 1320); heli.tO2 = osc('sine', 2650); heli.tF = flt('lowpass', 1800, 0.7); heli.tG = gn(0.035); // turbine
  heli.tO.connect(heli.tF); heli.tO2.connect(heli.tF); chain(heli.tF, heli.tG, heli.g);
  for (const o of [heli.am, heli.thO, heli.tO, heli.tO2]) o.start();
}
function heliUpdate(dt) {
  if (!heli) return;
  const k = Math.min(1, dt * 4);
  hs.x += (hs.tx - hs.x) * k; hs.z += (hs.tz - hs.z) * k; hs.y += (hs.ty - hs.y) * k;
  const sp = place(hs.x, hs.z, 30, 420), d3 = Math.hypot(sp.d, hs.y - (G.camera ? G.camera.position.y : 0)), near = clamp(30 / Math.max(30, d3), 0, 1);
  to(heli.g.gain, hs.on && G.mode !== 'title' ? 0.22 * near * (1 - smoothstep(300, 420, sp.d)) : 0, hs.on ? 0.3 : 0.8);
  to(heli.p.pan, sp.pan, 0.1);
  to(heli.chopF.frequency, 200 + 520 * near, 0.2); to(heli.tF.frequency, 600 + 1600 * near, 0.2);
}

// ───────────────────────── v2: modes, menus, venues, photo ─────────────────────────
let bigT = -1, uiPend = null, countdown = 0, venueT = -1, finishT = -1;
function big() { bigT = ctx.currentTime; uiPend = null; }
function fxUi(type) {
  const t = ctx.currentTime, d = B.ui;
  switch (type) {
    case 'move': tone(t, 1900, 0.03, { type: 'triangle', g: 0.008, dest: d }); break;
    case 'select': tone(t, 1320, 0.05, { type: 'triangle', g: 0.012, dest: d }); tone(t + 0.045, 1980, 0.08, { type: 'triangle', g: 0.012, dest: d }); break;
    case 'open': tone(t, 700, 0.09, { g: 0.016, f2: 1200, glide: 0.07, dest: d }); burst(t, 0.06, { kind: 'pink', ft: 'bandpass', f: 2000, q: 0.8, g: 0.008, dest: d }); break;
    case 'close': tone(t, 1100, 0.09, { g: 0.014, f2: 600, glide: 0.07, dest: d }); break;
    case 'buy': burst(t, 0.02, { kind: 'white', ft: 'highpass', f: 5000, g: 0.012, dest: d }); tone(t + 0.01, 2093, 0.15, { type: 'triangle', g: 0.014, dest: d }); break;
    case 'deny': tone(t, 220, 0.09, { type: 'square', g: 0.008, lp: 900, dest: d }); tone(t + 0.11, 196, 0.12, { type: 'square', g: 0.008, lp: 900, dest: d }); break;
    case 'win': [79, 84, 88].forEach((n, i) => bell(t + i * 0.07, n, 0.35, 0.02, d)); break;
    default: break;
  }
}
function fxCount(go) {
  const t = ctx.currentTime; big();
  if (!go) tone(t, 880, 0.12, { type: 'square', g: 0.034, lp: 2400, hold: 0.06, dest: B.ui });
  else { tone(t, 1760, 0.3, { type: 'square', g: 0.03, lp: 3000, hold: 0.15, dest: B.ui }); tone(t, 880, 0.3, { type: 'square', g: 0.02, lp: 2000, hold: 0.15, dest: B.ui }); }
}
const MEDAL = { gold: 3, silver: 2, bronze: 1 };
function fxMedal(m) {
  const t = ctx.currentTime; m = typeof m === 'string' ? (MEDAL[m] || 0) : (m | 0);
  if (m <= 0) { bell(t, 72, 0.5, 0.03); bell(t + 0.12, 67, 0.7, 0.025); return; }
  const notes = [72, 76, 79, 84].slice(0, m + 1);
  notes.forEach((n, i) => bell(t + i * 0.09, n, 0.6, 0.035 + 0.008 * m));
  const tt = t + notes.length * 0.09;
  if (m >= 2) for (const n of (m === 3 ? [60, 64, 67, 71, 74] : [60, 64, 67, 72])) rhodes(tt, n, 1.2 + 0.3 * m, 0.03, B.ui);
  tone(tt, mf(48), 1.2, { type: 'triangle', g: 0.035 + 0.015 * m, lp: 400, dest: B.ui });
}
function fxActivity(d) {
  const t = ctx.currentTime, st = d.state;
  if (st === 'start') {
    big(); if (d.kind === 'trial') { countdown = 6; return; } // the 3-2-1-GO beeps follow on the countdown's 'ui' events
    bell(t, 76, 0.4, 0.04); bell(t + 0.1, 83, 0.6, 0.04);
    burst(t, 0.4, { kind: 'pink', ft: 'bandpass', f: 400, f2: 2400, a: 0.15, g: 0.03, dest: B.ui });
  } else if (st === 'checkpoint') { big(); bell(t, 88, 0.35, 0.055); bell(t + 0.07, 95, 0.5, 0.04); }
  else if (st === 'finish') { big(); finishT = t; countdown = 0; fxMedal(d.medal ?? (d.kind === 'trial' || d.kind === 'drift' ? 0 : 2)); }
  else if (st === 'record') {
    big(); countdown = 0;
    let d0 = 0.75; if (t - finishT > 0.3) { fxMedal(d.medal ?? 2); d0 = 0.5; }
    [91, 95, 98, 103].forEach((n, i) => bell(t + d0 + i * 0.06, n, 0.5, 0.022));
  } else if (st === 'fail') {
    big(); countdown = 0;
    [64, 60].forEach((n, i) => tone(t + i * 0.18, mf(n), 0.3, { type: 'square', g: 0.02, lp: 1000, dest: B.ui }));
    tone(t + 0.36, mf(52), 0.7, { type: 'sawtooth', g: 0.03, lp: 500, dest: B.ui });
  }
}
function fxChallenge() {
  const t = ctx.currentTime; big();
  [84, 88, 91, 96].forEach((n, i) => bell(t + i * 0.055, n, 0.45, 0.032));
  burst(t + 0.22, 0.4, { kind: 'white', ft: 'highpass', f: 7000, a: 0.05, g: 0.012, dest: B.ui });
}
function fxVenue(type) {
  const t = ctx.currentTime, d = B.ui;
  if (type === 'open' || type === 'close') { if (t - bigT > 0.25) uiPend = type; return; }
  if (type === 'deny') { big(); fxUi('deny'); return; }
  big(); venueT = t;
  switch (type) {
    case 'buy': // till: drawer, two key clicks, a bell
      tone(t, 2500, 0.015, { type: 'triangle', g: 0.012, dest: d }); tone(t + 0.06, 2300, 0.015, { type: 'triangle', g: 0.012, dest: d });
      burst(t + 0.1, 0.18, { kind: 'brown', ft: 'bandpass', f: 500, f2: 250, q: 1, g: 0.05, dest: d });
      bell(t + 0.16, 96, 0.8, 0.026, d); break;
    case 'eat': // a bowl set down, then chopsticks
      tone(t, 210, 0.22, { g: 0.06, f2: 180, dest: d }); tone(t, 1740, 0.35, { g: 0.012, dest: d }); tone(t, 2830, 0.2, { g: 0.006, dest: d });
      burst(t, 0.04, { kind: 'pink', ft: 'bandpass', f: 900, g: 0.03, dest: d });
      tone(t + 0.16, 2400, 0.03, { type: 'triangle', g: 0.01, dest: d }); tone(t + 0.22, 2700, 0.03, { type: 'triangle', g: 0.01, dest: d }); break;
    case 'sleep':
      pad(t, [57, 60, 64, 67], 2.2, 0.012, d, 900);
      [79, 76, 72, 67].forEach((n, i) => bell(t + i * 0.3, n, 0.9, 0.02, d)); break;
    case 'outfit':
      burst(t, 0.25, { kind: 'pink', ft: 'bandpass', f: 2500, f2: 1200, q: 0.6, a: 0.08, g: 0.03, dest: d });
      burst(t + 0.3, 0.2, { kind: 'pink', ft: 'bandpass', f: 1800, f2: 3000, q: 0.6, a: 0.06, g: 0.025, dest: d }); break;
    case 'win': fxMedal(2); break;
    case 'tune': // ratchet + a clunk
      for (let i = 0; i < 10; i++) { burst(t + i * 0.035, 0.015, { kind: 'white', ft: 'bandpass', f: 3200, q: 2, g: 0.03, dest: d }); tone(t + i * 0.035, 1600, 0.02, { type: 'triangle', g: 0.01, dest: d }); }
      tone(t + 0.4, 180, 0.12, { g: 0.04, f2: 120, dest: d }); break;
    default: fxUi('select'); break;
  }
}
function fxShutter() {
  const t = ctx.currentTime, d = B.ui; big();
  burst(t, 0.012, { kind: 'white', ft: 'highpass', f: 3000, g: 0.05, dest: d }); tone(t, 900, 0.02, { type: 'square', g: 0.01, lp: 3000, dest: d });
  burst(t + 0.07, 0.03, { kind: 'white', ft: 'bandpass', f: 2200, q: 1.2, g: 0.04, dest: d }); tone(t + 0.07, 600, 0.03, { type: 'triangle', g: 0.014, dest: d });
}

// ───────────────────────── v2: vending-machine hum ─────────────────────────
let vend = null, vendT = 0, vendNear = null;
function vendUpdate(p, dt) {
  const V = props.VENDING;
  if ((vendT -= dt) <= 0) {
    vendT = 0.3; vendNear = null;
    if (V && V.length && p && p.pos && !p.inVehicle && G.mode !== 'title') {
      let bd = 12 * 12;
      for (const m of V) { const dx = m.x - p.pos.x, dz = m.z - p.pos.z, d2 = dx * dx + dz * dz; if (d2 < bd) { bd = d2; vendNear = m; } }
    }
  }
  if (!vend) {
    if (!vendNear) return;
    vend = { g: gn(0), p: pan(0) }; chain(vend.g, vend.p, B.city);
    const o = osc('sine', 118), o2 = osc('sine', 236), g2 = gn(0.35); o.connect(vend.g); chain(o2, g2, vend.g); o.start(); o2.start();
    const nf = flt('bandpass', 900, 2), ng = gn(0.3); loopNoise('pink', nf, ng, vend.g);
  }
  const sp = vendNear ? place(vendNear.x, vendNear.z, 2.5, 14) : null;
  to(vend.g.gain, sp ? 0.02 * sp.g : 0, 0.3); if (sp) to(vend.p.pan, sp.pan, 0.1);
}

// ───────────────────────── round 3: weapons, hits, people, crowd, jump ─────────────────────────
const R3 = { swings: 0, hits: 0, grunts: 0, crimes: 0, jumps: 0, lands: 0, roofs: 0, alarms: 0, draws: 0 };
let hitTok = 4, hitTokT = 0, lastCombatHit = -9, gruntTok = 4, crimeT = -9;
/** Filtered-noise whoosh sweeping f0 → f1 (a weapon through the air). */
function whoosh(t, dest, f0, f1, len, g, q = 1.1, kind = 'pink') {
  burst(t, len * 0.6, { kind, ft: 'bandpass', f: f0, f2: f1, glide: len, q, a: len * 0.4, g, dest });
}
/** A short voiced sound: sawtooth through two formants + breath (grunts, gasps, "oof"). Never words. */
function voice(t, dest, f0, f1, len, g, F1 = 650, F2 = 1150) {
  const s = osc('sawtooth', f0); s.frequency.setValueAtTime(f0, t); s.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + len);
  const a = flt('bandpass', F1, 3), b = flt('bandpass', F2, 4), bg = gn(0.6), o = gn(0);
  s.connect(a); chain(s, b, bg); a.connect(o); bg.connect(o); o.connect(dest);
  const end = env(o.gain, t, g, 0.018, len * 0.25, len * 0.75);
  s.start(t); s.stop(end + 0.03); done([s], [s, a, b, bg, o]);
  burst(t, len * 0.8, { kind: 'pink', ft: 'bandpass', f: F2, q: 1, a: 0.02, g: g * 0.35, dest });
}
// voice pitch per archetype (kids never get hurt, so they never grunt)
const VOX = { office: 118, street: 104, host: 124, elder: 96, casualW: 215, nightW: 228, kid: 300 };
const WSW = { // weapon swings: f0 → f1, length, gain, q
  fists: [950, 480, 0.09, 0.05, 0.9], bat: [380, 150, 0.24, 0.1, 1.2], bokken: [1300, 560, 0.13, 0.075, 1.3], katana: [2900, 1300, 0.15, 0.06, 1.6],
};
function fxSwing(d) {
  const t = ctx.currentTime, w = d.weapon || 'fists'; R3.swings++;
  const out = d.x === undefined ? B.sfx : (spatial(d.x, d.z, 7, 50) || null); if (!out) return;
  const cb = (G.combat && G.combat.combo) || 0, up = 1 + 0.06 * (cb % 3);
  if (d.style === 'throw' || w === 'shuriken') { // a flick of the wrist, then the star zips away
    whoosh(t, out, 1500, 800, 0.06, 0.03);
    burst(t + 0.02, 0.2, { kind: 'white', ft: 'bandpass', f: 5200, f2: 2200, glide: 0.22, q: 2.5, a: 0.02, g: 0.05, dest: out });
    tone(t + 0.02, 3400, 0.2, { g: 0.008, f2: 2500, dest: out });
    return;
  }
  const s = WSW[w] || WSW.fists;
  whoosh(t, out, s[0] * up, s[1] * up, s[2], s[3], s[4]);
  if (w === 'bat') burst(t, 0.2, { kind: 'brown', ft: 'lowpass', f: 300, a: 0.08, g: 0.06, dest: out });
  if (w === 'bokken') whoosh(t + 0.015, out, 2200 * up, 900, 0.1, 0.03, 2);
  if (w === 'katana') { // the blade sings faintly as it cuts the air
    whoosh(t, out, 6000, 3000, 0.12, 0.03, 2.2, 'white');
    for (const f of [3150, 4870, 6930]) tone(t + 0.03, f, 0.5, { g: 0.0035, dest: out });
  }
}
function fxDraw(w) {
  const t = ctx.currentTime, d = B.sfx; R3.draws++;
  if (w === 'katana') { // draw: a long metallic slide and a ring
    burst(t, 0.32, { kind: 'white', ft: 'bandpass', f: 2600, f2: 6500, glide: 0.3, q: 3, a: 0.05, g: 0.07, dest: d });
    for (const f of [2210, 3420, 5150]) tone(t + 0.3, f, 0.8, { g: 0.01, dest: d });
  } else if (w === 'bat') { tone(t, 210, 0.12, { type: 'triangle', g: 0.08, f2: 180, dest: d }); burst(t, 0.06, { kind: 'brown', ft: 'lowpass', f: 600, g: 0.1, dest: d }); }
  else if (w === 'bokken') { tone(t, 620, 0.06, { type: 'triangle', g: 0.05, dest: d }); tone(t + 0.07, 760, 0.05, { type: 'triangle', g: 0.036, dest: d }); }
  else if (w === 'shuriken') { for (let i = 0; i < 3; i++) tone(t + i * 0.05, rnd(4800, 7200), 0.09, { g: 0.016, dest: d }); }
  else burst(t, 0.12, { kind: 'pink', ft: 'bandpass', f: 1700, q: 0.7, a: 0.03, g: 0.04, dest: d }); // fists: a cloth rustle
}
function fxClang(t, out, k) { // car panel: inharmonic partials, a dent thud, grit
  const base = rnd(300, 470);
  for (const r of [1, 2.32, 3.94, 5.61]) tone(t + Math.random() * 0.008, base * r, rnd(0.35, 0.8), { type: 'triangle', g: 0.035 * k / r ** 0.4, dest: out });
  tone(t, 115, 0.2, { g: 0.18 * k, f2: 55, dest: out });
  burst(t, 0.09, { kind: 'white', ft: 'bandpass', f: 2400, q: 2, g: 0.07 * k, dest: out });
}
function fxGlassTick(t, out, k) { for (let i = 0; i < 3; i++) { const tt = t + 0.02 + Math.random() * 0.12; tone(tt, rnd(4200, 7800), rnd(0.03, 0.07), { g: 0.012 * k, dest: out }); burst(tt, 0.02, { kind: 'white', ft: 'highpass', f: 6000, q: 1.5, g: 0.02 * k, dest: out }); } }
function fxHit(d) {
  const t = ctx.currentTime;
  // (review: the stand-in alarm that ran here is gone — vehicles.js sends 'alarm' itself and knows which cars may wail;
  //  the stand-in set off showroom display cars)
  if (hitTok < 1) return; hitTok--; lastCombatHit = t; R3.hits++;
  const out = spatial(d.x ?? cam.x, d.z ?? cam.z, 8, 90); if (!out) return;
  const w = d.weapon || 'fists', tg = d.target || 'ped', k = clamp((d.dmg || 20) / 40, 0.35, 1.3);
  if (tg === 'vehicle') {
    fxClang(t, out, w === 'bat' ? k * 1.2 : k * 0.8);
    if (w === 'katana' || w === 'shuriken' || Math.random() < 0.3) fxGlassTick(t, out, 0.8);
    return;
  }
  if (tg === 'dummy') { // padded bag: soft deep thump, the chain creaks
    tone(t, 105, 0.2, { g: 0.24 * k, f2: 62, dest: out }); burst(t, 0.14, { kind: 'brown', ft: 'lowpass', f: 380, g: 0.28 * k, dest: out });
    burst(t, 0.03, { kind: 'pink', ft: 'bandpass', f: 1100, q: 0.8, g: 0.03, dest: out });
    tone(t + 0.1, 310, 0.25, { type: 'triangle', f2: 270, g: 0.007, dest: out }); tone(t + 0.12, 2600, 0.08, { g: 0.003, dest: out });
    return;
  }
  // a person (ped / static / police): body thud, no gore — the weapon gives it its colour
  tone(t, 88, 0.18, { g: 0.22 * k, f2: 42, glide: 0.14, dest: out });
  burst(t, 0.11, { kind: 'brown', ft: 'lowpass', f: 550, g: 0.24 * k, dest: out });
  if (w === 'fists') burst(t, 0.05, { kind: 'pink', ft: 'bandpass', f: 1500, q: 0.8, f2: 600, g: 0.07, dest: out });
  else if (w === 'bat') { tone(t, 520, 0.08, { type: 'triangle', g: 0.05, dest: out }); tone(t, 1130, 0.05, { type: 'triangle', g: 0.02, dest: out }); }
  else if (w === 'bokken') { tone(t, 880, 0.05, { type: 'triangle', g: 0.04, dest: out }); tone(t, 1720, 0.03, { type: 'triangle', g: 0.015, dest: out }); }
  else if (w === 'katana') burst(t, 0.07, { kind: 'white', ft: 'bandpass', f: 3600, f2: 1600, glide: 0.07, q: 1.4, g: 0.06, dest: out });
  else if (w === 'shuriken') { tone(t, 3900, 0.03, { type: 'triangle', g: 0.02, dest: out }); }
  if (d.lethal) tone(t + 0.02, 60, 0.3, { g: 0.12, f2: 38, dest: out });
}
function fxShurikenStick(x, z) { // missed: it bites into wood / a sign
  const out = spatial(x, z, 6, 50); if (!out) return; const t = ctx.currentTime;
  tone(t, 1250, 0.09, { type: 'triangle', g: 0.03, f2: 1100, dest: out }); tone(t, 2950, 0.25, { g: 0.006, dest: out });
  burst(t, 0.03, { kind: 'white', ft: 'bandpass', f: 3000, q: 1.5, g: 0.03, dest: out });
}
function fxGrunt(x, z, ped, kind) {
  if (ped && ped.arch === 'kid') return;
  if (gruntTok < 1) return; gruntTok--; R3.grunts++;
  const arch = ped && ped.arch, f = (VOX[arch] || 120) * rnd(0.93, 1.07);
  const out = spatial(x, z, 7, 60); if (!out) return;
  const t = ctx.currentTime + 0.03;
  if (kind === 'hurt') voice(t, out, f * 1.15, f * 0.85, rnd(0.12, 0.18), 0.09, 620, 1150);
  else if (kind === 'dead') voice(t, out, f * 1.05, f * 0.55, 0.42, 0.08, 520, 980);
  else voice(t, out, f * 1.2, f * 0.7, 0.28, 0.09, 580, 1050); // knocked down
}
function fxFall(x, z, delay = 0.35) { // body meets pavement: a dull thud and a cloth slap
  const out = spatial(x, z, 7, 60); if (!out) return; const t = ctx.currentTime + delay;
  tone(t, 72, 0.25, { g: 0.2, f2: 38, dest: out }); burst(t, 0.2, { kind: 'brown', ft: 'lowpass', f: 420, g: 0.2, dest: out });
  burst(t + 0.02, 0.14, { kind: 'pink', ft: 'bandpass', f: 1600, q: 0.7, g: 0.025, dest: out });
}
function fxCrime(d) {
  const t = ctx.currentTime; if (t - crimeT < 3.5) return;
  const dx = (d.x ?? cam.x) - cam.x, dz = (d.z ?? cam.z) - cam.z; if (dx * dx + dz * dz > 65 * 65) return;
  crimeT = t; R3.crimes++;
  const n = d.kind === 'body' ? 1 : Math.min(5, 2 + ((d.seen || 0) > 0 ? 2 : 0) + (d.kind === 'kill' ? 1 : 0));
  for (let i = 0; i < n; i++) { // gasps: a sharp inhale, some voiced "oh"
    const a = Math.random() * 6.283, x = (d.x ?? cam.x) + Math.cos(a) * rnd(2, 7), z = (d.z ?? cam.z) + Math.sin(a) * rnd(2, 7);
    const out = spatial(x, z, 8, 70); if (!out) continue;
    const tt = t + 0.08 + Math.random() * 0.3, fem = Math.random() < 0.5;
    burst(tt, 0.3, { kind: 'pink', ft: 'bandpass', f: rnd(800, 1100), f2: rnd(1300, 1700), glide: 0.25, q: 1.6, a: 0.05, g: 0.05, dest: out });
    if (Math.random() < 0.6) voice(tt + 0.05, out, (fem ? 240 : 140) * rnd(0.9, 1.15), (fem ? 300 : 175), 0.3, 0.05, 560, 900);
  }
  if (d.kind === 'body') return;
  for (let r = 0; r < 3; r++) { // running feet scattering away
    const a = Math.random() * 6.283, x = (d.x ?? cam.x) + Math.cos(a) * rnd(3, 8), z = (d.z ?? cam.z) + Math.sin(a) * rnd(3, 8);
    const out = spatial(x, z, 7, 60); if (!out) continue;
    const st = rnd(0.28, 0.34); let tt = t + 0.35 + Math.random() * 0.3;
    for (let i = 0; i < 9; i++, tt += st) {
      const fade = 1 - i / 10;
      tone(tt, 70 + Math.random() * 12, 0.05, { g: 0.08 * fade, f2: 45, dest: out });
      burst(tt, 0.045, { kind: 'white', ft: 'bandpass', f: rnd(900, 1600), q: 0.9, g: 0.04 * fade, dest: out });
    }
  }
}

// car alarm on a parked car that took a hit (one voice, original pattern: sweep · two-tone · fast beeps)
let alarm = null, alarmEv = false;
function alarmFor(x, z, veh, managed = false) {
  const V = G.vehicles; if (!V || (x === undefined && !veh)) return;
  let best = veh || null, bd = 16;
  if (!best) for (const v of V) { if (!v || v.removed || !v.pos) continue; const dx = v.pos.x - x, dz = v.pos.z - z, d2 = dx * dx + dz * dz; if (d2 < bd) { bd = d2; best = v; } }
  if (!best || best.driver || best.type === 'police' || (best.spec && best.spec.bike)) return;
  if (!alarm) { alarm = { o: osc('square', 900), f: flt('bandpass', 1400, 1.1), g: gn(0), p: pan(0), v: null, t: 0, on: false }; chain(alarm.o, alarm.f, alarm.g, alarm.p, B.city); alarm.o.start(); }
  if (!alarm.on || alarm.v !== best) R3.alarms++;
  alarm.v = best; alarm.t = 0; alarm.on = true; alarm.managed = managed;
}
function alarmUpdate(dt) {
  if (!alarm) return;
  const v = alarm.v;
  alarm.t += dt;
  if (alarm.on && (!v || v.removed || v.driver || G.mode === 'title' || (alarm.managed ? v.alarm === false || alarm.t > 30 : alarm.t > 14))) alarm.on = false;
  if (!alarm.on) { to(alarm.g.gain, 0, 0.05); return; }
  const c = alarm.t % 6; let f, gate = 1;
  if (c < 2) f = 650 + 800 * ((c * 1.6) % 1);
  else if (c < 4) f = ((c * 4) | 0) % 2 ? 1250 : 940;
  else { f = 1500; gate = ((c * 7) | 0) % 2; }
  to(alarm.o.frequency, f, 0.004);
  const sp = place(v.pos.x, v.pos.z, 6, 120);
  to(alarm.g.gain, 0.05 * sp.g * gate, 0.006); to(alarm.p.pan, sp.pan, 0.1);
}

// jump: push, wind at the apex of a big one, landing by height, a clonk on a car roof
const J = { init: false, air: false, y0: 0, maxY: 0, lastY: 0, vyP: 0, apex: false, airT: 0 };
function fxJumpPush(k) {
  const t = ctx.currentTime, d = B.sfx; R3.jumps++;
  burst(t, 0.05, { kind: 'white', ft: 'bandpass', f: 1600, q: 0.9, g: 0.04, dest: d }); // shoe scuff
  burst(t, 0.12, { kind: 'pink', ft: 'bandpass', f: 600, f2: 1200, glide: 0.1, q: 0.8, a: 0.02, g: 0.025 * k, dest: d }); // cloth + breath
  tone(t, 65, 0.06, { g: 0.06, f2: 45, dest: d });
}
function fxApexWind(k) {
  const t = ctx.currentTime, d = B.sfx;
  burst(t - 0.05, 0.5, { kind: 'pink', ft: 'bandpass', f: 520, f2: 380, glide: 0.6, q: 0.7, a: 0.2, hold: 0.1, g: 0.03 * k, dest: d });
  burst(t, 0.4, { kind: 'white', ft: 'bandpass', f: 2600, f2: 1800, glide: 0.5, q: 0.8, a: 0.18, g: 0.008 * k, dest: d });
}
function fxLand(h, roof, p) {
  const t = ctx.currentTime, d = B.sfx, k = clamp(h / 2.5, 0.2, 1.4); R3.lands++;
  burst(t, 0.05, { kind: 'white', ft: 'bandpass', f: 1300, q: 0.9, g: 0.04 + 0.03 * k, dest: d });
  tone(t, 92, 0.1 + 0.12 * k, { g: Math.min(0.26, 0.05 + 0.13 * k), f2: 44, dest: d });
  burst(t, 0.08 + 0.1 * k, { kind: 'brown', ft: 'lowpass', f: 520, g: 0.04 + 0.13 * k, dest: d });
  const wet = roomCur ? 0 : G.env.wet || 0;
  if (wet > 0.2 && !roof) burst(t + 0.01, 0.14, { kind: 'white', ft: 'highpass', f: 3200, q: 0.7, g: 0.05 * wet * k, dest: d });
  if (h > 3.2) voice(t + 0.02, d, 130, 95, 0.16, 0.05, 600, 1100); // "oof"
  if (roof) { // sheet steel flexing under his shoes
    R3.roofs++;
    const b = rnd(150, 190);
    for (const r of [1, 2.43, 4.1]) tone(t, b * r, rnd(0.25, 0.5), { type: 'triangle', g: 0.05 * Math.min(1, k + 0.3) / r ** 0.3, dest: d });
    tone(t + 0.04, 270, 0.12, { g: 0.05, f2: 205, dest: d });
  }
}
function jumpUpdate(p, dt) {
  if (!p || !p.pos || p.inVehicle || G.mode !== 'play' || p.dead) { J.init = false; J.air = false; return; }
  if (dt <= 0) return;
  const y = p.pos.y;
  if (!J.init) { J.init = true; J.lastY = y; J.vyP = 0; return; }
  const vy = (y - J.lastY) / dt; J.lastY = y;
  if (Math.abs(vy) > 45) { J.air = false; J.vyP = 0; return; } // teleport / lift
  let air = p.airborne;
  if (air === undefined) air = J.air ? !(J.vyP < -0.5 && Math.abs(vy) < 0.3) : vy > 1.5; // fallback until player.js sets airborne
  if (air && !J.air) {
    J.air = true; J.y0 = y; J.maxY = y; J.apex = false; J.airT = 0;
    if (vy > 1.8 && p.state !== 'down') fxJumpPush(clamp(vy / 6, 0.4, 1.3));
  } else if (air) {
    J.airT += dt; if (y > J.maxY) J.maxY = y;
    if (!J.apex && vy <= 0 && J.airT > 0.12) { J.apex = true; const rise = J.maxY - J.y0; if (rise > 1.5 || (p.speed || 0) > 5.5) fxApexWind(clamp(Math.max(rise / 2, (p.speed || 0) / 7), 0.5, 1.3)); }
  } else if (J.air) {
    J.air = false;
    const h = J.maxY - y;
    if (h > 0.25 || J.airT > 0.25) {
      let roof = false;
      if (y > 0.6 && G.vehicles) for (const v of G.vehicles) { if (!v || v.removed || !v.pos) continue; const dx = v.pos.x - p.pos.x, dz = v.pos.z - p.pos.z, dy = y - (v.pos.y || 0); if (dx * dx + dz * dz < 6.8 && dy > 0.6 && dy < 3.4 && !(v.spec && v.spec.bike)) { roof = true; break; } }
      fxLand(Math.max(h, 0.3), roof, p);
    }
  }
  J.vyP = vy;
}
function weaponPoll() {
  const c = G.combat, w = c && c.owner ? c.weapon : null;
  if (w !== weaponPoll.last) { if (weaponPoll.last !== undefined && w && G.mode === 'play') fxDraw(w); weaponPoll.last = w; }
}
weaponPoll.last = undefined;

// ───────────────────────── round 3: karaoke tune + clock (venues.js rhythm game) ─────────────────────────
// A song = {bpm, lead (count-in beats), mel: [[beat from the first sung bar, midi, len beats]], bars, chords: [[root pc, quality]]}.
// The built-in song (original): C major, 104 bpm, 4-beat count-in, 16 bars. venues.js may hand over its own chart with
// playTune('karaoke', {bpm, lead, notes: [{b (beat incl. lead), m (midi)}]}) — then the guide melody plays exactly those notes.
const KT_CHORDS = [[0, 'maj7'], [9, 'm7'], [5, 'maj7'], [7, '7'], [0, 'maj7'], [4, 'm7'], [5, 'maj7'], [7, '7'],
  [9, 'm7'], [5, 'maj7'], [0, 'maj7'], [7, '7'], [5, 'maj7'], [7, 'sus'], [0, 'maj7'], [0, 'maj7']];
const KT_MEL = [[0, 76, 1], [1, 79, 1], [2, 84, 1.5], [3.5, 83, 0.5], [4, 81, 1], [5, 79, 1], [6, 76, 2], [8, 77, 1], [9, 81, 1], [10, 84, 1], [11, 81, 1],
  [12, 79, 1.5], [13.5, 77, 0.5], [14, 74, 2], [16, 76, 0.5], [16.5, 76, 0.5], [17, 79, 1], [18, 84, 1], [19, 86, 1], [20, 83, 1], [21, 79, 1], [22, 76, 2],
  [24, 77, 1], [25, 76, 0.5], [25.5, 77, 0.5], [26, 81, 1], [27, 84, 1], [28, 83, 1], [29, 81, 1], [30, 79, 2], [32, 81, 1], [33, 84, 1], [34, 88, 1.5],
  [35.5, 86, 0.5], [36, 84, 1], [37, 81, 1], [38, 77, 2], [40, 79, 1], [41, 76, 0.5], [41.5, 79, 0.5], [42, 84, 1], [43, 88, 1], [44, 86, 1.5], [45.5, 84, 0.5],
  [46, 83, 2], [48, 81, 1], [49, 84, 1], [50, 86, 1], [51, 84, 1], [52, 83, 0.5], [52.5, 84, 0.5], [53, 86, 1], [54, 79, 2], [56, 88, 1], [57, 86, 1], [58, 84, 2], [60, 84, 3]];
const KT_SONG = { bpm: 104, lead: 4, mel: KT_MEL, bars: 16, chords: KT_CHORDS };
const KT_TRIADS = [[0, 'maj7', [0, 4, 7]], [9, 'm7', [9, 0, 4]], [5, 'maj7', [5, 9, 0]], [7, '7', [7, 11, 2]], [2, 'm7', [2, 5, 9]], [4, 'm7', [4, 7, 11]]];
/** Build a song from venues' chart: lengths from the gaps, one chord per bar = the triad covering most of the bar's melody. */
function ktSongFrom(o) {
  const lead = Math.max(0, Math.round(o.lead ?? 4)), bpm = clamp(+o.bpm || 100, 50, 200);
  const ns = (o.notes || []).map(n => [(+n.b || 0) - lead, (n.m ?? n.midi ?? 72) | 0]).filter(n => n[0] >= 0).sort((a, b) => a[0] - b[0]);
  const mel = ns.map((n, i) => [Math.round(n[0] * 2) / 2, n[1], clamp((i + 1 < ns.length ? ns[i + 1][0] : n[0] + 2) - n[0], 0.5, 2)]);
  const bars = Math.max(1, Math.ceil(((mel.length ? mel[mel.length - 1][0] + mel[mel.length - 1][2] : 4)) / 4));
  const chords = [];
  for (let b = 0; b < bars; b++) {
    let best = KT_TRIADS[0], bs = -1;
    for (const tr of KT_TRIADS) { let s = 0; for (const m of mel) if (m[0] >= b * 4 && m[0] < b * 4 + 4 && tr[2].includes(mod12(m[1]))) s += m[2] * (m[0] % 1 ? 0.6 : 1) + (m[0] === b * 4 ? 1 : 0); if (s > bs) { bs = s; best = tr; } }
    chords.push([best[0], best[1]]);
  }
  return { bpm, lead, mel, bars, chords };
}
const KCLK = { playing: false, done: false, bpm: 104, secPerBeat: 60 / 104, beat: -4, bar: -1, beatInBar: 0, length: 64, countIn: 4, sec: 0,
  notes: KT_MEL.map(([beat, midi, len]) => ({ beat, len, midi, lane: midi <= 76 ? 0 : midi <= 79 ? 1 : midi <= 84 ? 2 : 3 })) };
const kt = { t0: 0, useCtx: false, R: null, g: null, timer: 0, song: KT_SONG };
const KT_DEF = {
  key: 0, bpm: 104, div: 2, swing: 0.5,
  song() { return [[0, 'maj7']]; },
  setup(R) { R.mi = 0; },
  play(R, bar, i, t) {
    const S = R.song, D = R.in, step = bar * 8 + i, beat = step / 2 - S.lead;
    if (beat < 0) { if (step % 2 === 0) rim(t, (beat + S.lead) % 4 === 0 ? 0.05 : 0.035, D); return; } // count-in clicks
    const b = Math.floor(beat / 4), bi = (beat - b * 4) * 2; // bar of the song, eighth within it
    if (b >= S.bars) { if (b === S.bars && bi === 0) { kick(t, 0.2, D, 120, 45, 0.5); crash(t, 0.02, D); } if (beat >= S.bars * 4 + 2) R.done = true; return; }
    const ch = S.chords[b] || [0, 'maj7'];
    if (bi % 4 === 0) kick(t, 0.2, D, 120, 45, 0.3); if (bi % 4 === 2) snare(t, 0.05, D, 1700, 0.14, 180);
    hat(t, bi % 2 ? 0.008 : 0.012, R.Rt);
    if (bi % 2 === 0) bassNote(t, bassRoot(0, ch) + 12 + (bi === 4 ? 7 : 0), R.sd * 1.6, 0.14, D, 'sine');
    if (bi === 0) voicing(0, ch, 55, 72).forEach((n, k) => rhodes(t + k * 0.01, n, R.sd * 7, 0.022, R.Lt));
    while (R.mi < S.mel.length && S.mel[R.mi][0] < beat - 0.01) R.mi++;
    while (R.mi < S.mel.length && Math.abs(S.mel[R.mi][0] - beat) < 0.01) { const m = S.mel[R.mi]; lead(t, m[1], m[2] * R.sd * 2 * 0.9, 0.035, D, 'synth'); R.mi++; }
  },
};
const ktAudible = () => !!(ctx && booted && !broken && ctx.state === 'running' && !muted && volume > 0);
function ktNow() { return kt.useCtx && ctx ? ctx.currentTime - (ctx.outputLatency || 0) : performance.now() / 1000; }
function ktPump() { try { if (kt.R && ctx) { pumpR(kt.R); if (kt.R.done) ktStop(1.2, true); } } catch (e) { console.error('[audio karaoke]', e); ktStop(0.2, true); } }
function ktStart(song) {
  ktStop(0.05);
  const S = kt.song = song || KT_SONG;
  KCLK.playing = true; KCLK.done = false; KCLK.bpm = S.bpm; KCLK.secPerBeat = 60 / S.bpm; KCLK.countIn = S.lead; KCLK.length = S.bars * 4;
  if (S !== KT_SONG) KCLK.notes = S.mel.map(([beat, midi, len]) => ({ beat, len, midi, lane: 0 }));
  if (ktAudible()) {
    kt.useCtx = true;
    kt.g = gn(0.4); kt.g.connect(B.room);
    kt.R = newRunner(Object.assign({}, KT_DEF, { bpm: S.bpm }), kt.g); kt.R.song = S; kt.t0 = kt.R.nextT;
    kt.timer = setInterval(ktPump, 25);
  } else { kt.useCtx = false; kt.t0 = performance.now() / 1000 + 0.15; }
}
/** Stop the sound. keepClock: the song ended by itself — the clock keeps counting until stopTune / tuneClock('stop'). */
function ktStop(fade = 0.3, keepClock = false) {
  if (kt.timer) { clearInterval(kt.timer); kt.timer = 0; }
  const R = kt.R, g = kt.g; kt.R = null; kt.g = null;
  if (g && ctx) { try { rampTo(g.gain, 0, fade); } catch (_) { /* */ } setTimeout(() => { try { g.disconnect(); } catch (_) { /* */ } if (R) for (const n of R.keep) { try { n.disconnect(); } catch (_) { /* */ } } }, (fade + 2) * 1000); }
  if (keepClock) { KCLK.done = true; return; }
  KCLK.playing = false;
}
function ktRead() {
  if (KCLK.playing) {
    const sec = ktNow() - kt.t0, b = sec / KCLK.secPerBeat - KCLK.countIn;
    KCLK.sec = sec; KCLK.beat = b; KCLK.bar = Math.floor(b / 4); KCLK.beatInBar = b - KCLK.bar * 4;
    if (b >= KCLK.length + 1) KCLK.done = true;
    if (b >= KCLK.length + 30) ktStop(0.3); // nobody stopped it: let the clock go
  }
  return KCLK;
}

// ───────────────────────── round 3: tower lift, PA announcement ─────────────────────────
function fxLift() {
  const t = ctx.currentTime, d = B.ui;
  tone(t, 98, 0.5, { type: 'sawtooth', g: 0.018, a: 0.35, hold: 1.3, lp: 260, dest: d }); // motor
  tone(t + 0.2, 430, 0.4, { g: 0.003, f2: 560, glide: 1.4, a: 0.3, hold: 1.0, dest: d }); // rising whine
  burst(t, 0.5, { kind: 'pink', ft: 'bandpass', f: 400, q: 0.6, a: 0.3, hold: 1.2, g: 0.012, dest: d }); // air in the shaft
  bell(t + 1.95, 84, 1.0, 0.03, d); bell(t + 1.95, 91, 0.7, 0.012, d);
}
/** A PA announcement: a four-note chime, then a voice too far and too echoey to make out, then two notes. */
function fxAnnounce(r, t) {
  const pa = r.pa;
  [79, 76, 72, 84].forEach((n, i) => { bell(t + i * 0.32, n, 1.2, 0.012, pa); bell(t + i * 0.32, n, 1.2, 0.008, r.wetOnly); });
  const t1 = t + 1.6, len = rnd(2.2, 3.2), s = osc('sawtooth', 190), F = flt('bandpass', 700, 2.5), o = gn(0);
  s.connect(F); chain(F, o); o.connect(pa); o.connect(r.wetOnly);
  let tt = t1; o.gain.setValueAtTime(0.0001, t1);
  while (tt < t1 + len) { // syllables
    const sl = rnd(0.11, 0.2);
    s.frequency.setValueAtTime(rnd(170, 215), tt); F.frequency.setValueAtTime(rnd(500, 1300), tt);
    o.gain.linearRampToValueAtTime(rnd(0.04, 0.07), tt + sl * 0.3); o.gain.linearRampToValueAtTime(0.004, tt + sl * 0.95);
    tt += sl + (Math.random() < 0.15 ? rnd(0.15, 0.3) : 0);
  }
  o.gain.linearRampToValueAtTime(0.0001, tt + 0.05);
  s.start(t1); s.stop(tt + 0.1); done([s], [s, F, o]);
  [84, 79].forEach((n, i) => bell(tt + 0.4 + i * 0.32, n, 1.2, 0.01, pa));
}

// ───────────────────────── events ─────────────────────────
function hookEvents() {
  const ok = () => ctx && booted && G.mode !== 'title';
  G.on('crash', d => { if (!ok() || !d) return; const pv = G.player && G.player.inVehicle; fxCrash(d.impulse || 3, d.x, d.z, !!pv && (d.vehicle === pv || d.other === pv)); });
  G.on('horn', d => { if (!ok() || !d) return; const pv = G.player && G.player.inVehicle; if (d.vehicle && d.vehicle === pv) return; fxHonk(d.x, d.z, d.vehicle); });
  G.on('enterVehicle', d => {
    if (!ok()) return;
    const v = d && d.vehicle; fxDoor(v && v.pos ? v.pos.x : undefined, v && v.pos ? v.pos.z : undefined, false);
  });
  G.on('exitVehicle', d => { if (!ok()) return; const v = d && d.vehicle; fxDoor(v && v.pos ? v.pos.x : undefined, v && v.pos ? v.pos.z : undefined, true); stationStop(); });
  G.on('pedHit', d => { if (!ok() || !d) return; if (d.by === 'punch') { if (ctx.currentTime - lastCombatHit < 0.25 || (G.combat && G.combat.owner)) return; fxPunch(d.x, d.z); } else fxBodyHit(d.x, d.z); });
  G.on('cash', d => { if (!ok() || !d || !d.amount) return; if (d.amount < 0 && ctx.currentTime - venueT < 0.3) return; fxCash(d.amount); });
  G.on('mission', d => { if (!ok() || !d) return; fxMission(d.state); });
  G.on('heat', d => { if (!ok() || !d) return; if (d.level > (d.prev || 0)) fxAlert(d.level, true); else if (d.level === 0 && d.prev > 0) fxAlert(0, false); });
  G.on('busted', () => { if (ok()) fxSting('busted'); });
  G.on('wasted', () => { if (ok()) fxSting('wasted'); });
  G.on('train', () => { if (ok() && jingleCool <= 0) { fxJingle(); jingleCool = 25; } });
  G.on('pause', () => { /* handled by mode in update */ });
  // v2
  G.on('room', d => { roomEv = d && d.room ? d.room : null; });
  G.on('door', d => { if (ok() && d && d.room) fxSlide(d.room, !!d.open); });
  G.on('boost', d => {
    if (!ok() || !d) return; const pv = G.player && G.player.inVehicle;
    if (!pv || (d.vehicle && d.vehicle !== pv)) return;
    if (d.on && !boostOn) { boostOn = true; boostT = 0; fxBoost(true); } else if (!d.on && boostOn) { boostOn = false; fxBoost(false); }
  });
  G.on('heli', d => {
    if (!ctx || !booted || !d) return;
    if (d.on && !heli) heliBuild();
    if (d.on && !hs.on) { hs.x = d.x; hs.z = d.z; hs.y = d.y ?? 40; }
    hs.on = !!d.on; hs.tx = d.x ?? hs.tx; hs.tz = d.z ?? hs.tz; hs.ty = d.y ?? hs.ty;
  });
  G.on('activity', d => { if (ok() && d) fxActivity(d); });
  G.on('challenge', () => { if (ok()) fxChallenge(); });
  G.on('venue', d => {
    if (!ok() || !d) return;
    const sk = d.spot && d.spot.kind;
    if (sk === 'karaoke' && d.type === 'close' && KCLK.playing) ktStop(0.6);
    if (d.type === 'lift') { big(); fxLift(); return; }
    fxVenue(d.type);
  });
  G.on('photo', () => { if (ok()) fxShutter(); });
  // round 3
  G.on('attack', d => { if (ok() && d) fxSwing(d); });
  G.on('hit', d => { if (ok() && d) fxHit(d); });
  G.on('pedhit', d => { if (ok() && d && d.by === 'vehicle') return; if (ok() && d && d.ped && Math.random() < 0.6) fxGrunt(d.x, d.z, d.ped, 'hurt'); });
  G.on('peddown', d => { if (!ok() || !d) return; fxGrunt(d.x, d.z, d.ped, 'down'); fxFall(d.x, d.z, 0.35); });
  G.on('peddead', d => { if (!ok() || !d) return; fxGrunt(d.x, d.z, d.ped, 'dead'); fxFall(d.x, d.z, 0.45); });
  G.on('crime', d => { if (ok() && d) fxCrime(d); });
  G.on('alarm', d => { alarmEv = true; if (!ok() || !d || !d.vehicle) return; if (d.on) alarmFor(undefined, undefined, d.vehicle, true); else if (alarm && alarm.v === d.vehicle) alarm.on = false; });
  G.on('shuriken', d => { if (ok() && d && d.stuck) fxShurikenStick(d.x, d.z); }); // optional: combat.js may emit {x, z, stuck: true}
  G.on('newgame', () => { if (alarm) alarm.on = false; if (KCLK.playing) ktStop(0.2); });
  G.on('ui', d => {
    if (!ctx || !booted || !d) return;
    const type = d.type;
    if (countdown > 0 && (type === 'move' || type === 'win')) { fxCount(type === 'win'); if (type === 'win') countdown = 0; return; }
    if (ctx.currentTime - bigT < 0.25) return; // a bigger sound for the same moment already played
    uiPend = type; // played next frame unless an activity / venue / photo sound claims the moment
  });
}

// ───────────────────────── public API ─────────────────────────
let hooked = false;
export function init() {
  try {
    if (!hooked) { hookEvents(); hooked = true; }
    const first = () => { resume(); };
    addEventListener('pointerdown', first, { once: true, capture: true });
    addEventListener('keydown', first, { once: true, capture: true });
    document.addEventListener('visibilitychange', onVisibility);
  } catch (e) { console.error('[audio.init]', e); }
}
/** Hidden tab: fade out fast, then suspend the context (no CPU, no sound). Visible again: resume + fade in. */
function onVisibility() {
  try {
    if (!ctx || !booted) return;
    if (document.hidden) {
      hidden = true; rampTo(mix.gain, 0, 0.05);
      setTimeout(() => { if (hidden && ctx.state === 'running') ctx.suspend().catch(() => {}); }, 120);
    } else {
      hidden = false;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      rampTo(mix.gain, G.mode === 'pause' ? 0 : 1, 0.5);
    }
  } catch (e) { console.error('[audio.visibility]', e); }
}

/** Called from the first user click: create/resume the AudioContext. */
export function resume() {
  try {
    if (broken) return;
    if (!ctx) boot();
    if (ctx && ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { broken = !ctx; console.error('[audio.resume]', e); }
}

let lastPlayerV = null, lastMode = '', radioPending = 0;
const MUSIC_G = 0.85;
export function update(dt) {
  try {
    if (!ctx || !booted) return;
    dt = dt || 0;
    // listener = camera
    const c = G.camera;
    if (c) {
      cam.x = c.position.x; cam.z = c.position.z;
      const e = c.matrixWorld.elements; let rx = e[0], rz = e[2]; const l = Math.hypot(rx, rz) || 1; cam.rx = rx / l; cam.rz = rz / l;
    }
    const mode = G.mode, title = mode === 'title', pause = mode === 'pause';
    // bus levels per mode
    // paused or hidden: silent (fast fade, no click)
    to(mix.gain, pause || hidden ? 0 : 1, 0.06);
    if (mode !== lastMode) {
      if (title) { stationStop(); engineStop(0.3); }
      else if (lastMode === 'title' || lastMode === '') { // game starts: bring the world in over ~1 s
        rampTo(B.city.gain, 1, 1.0); rampTo(B.veh.gain, 1, 1.0); rampTo(B.sfx.gain, 1, 0.6); rampTo(B.music.gain, MUSIC_G, 1.2);
      }
      lastMode = mode;
    }
    const on = title ? 0 : 1;
    to(B.city.gain, on, 0.3); to(B.veh.gain, on, 0.2); to(B.sfx.gain, on, 0.1); to(B.music.gain, on * MUSIC_G, 0.3);
    to(B.amb.gain, 1, 0.5);

    const p = G.player, v = !title && p ? p.inVehicle : null;
    // engine voice follows the player's vehicle
    if (v !== lastPlayerV) {
      if (eng) engineStop(0.6);
      if (v) { engineStart(v); if (!radioChosen) { radioChosen = true; stationIdx = 1; } radioPending = 0.5; }
      else { stationStop(); radioPending = 0; }
      lastPlayerV = v;
    } else if (v && eng && eng.type !== v.type) { engineStop(0.2); engineStart(v); }
    if (v && eng) engineUpdate(v, dt);
    driveUpdate(v, !!v && !pause);

    // radio
    if (!title && !pause && v && !G.modal && G.input && G.input.actHit && G.input.actHit('radio')) { radioChosen = true; setStation(stationIdx + 1, true); }
    if (radioPending > 0 && (radioPending -= (G.rawDt || dt || 0.016)) <= 0) { radioPending = 0; if (v) setStation(stationIdx, true); }
    if (rt) {
      pump();
      // muffle when the camera is well away from the car (orbit / cinematic)
      const sp = v ? place(v.pos.x, v.pos.z, 1, 1e9) : null, far = sp ? smoothstep(9, 20, sp.d) : 1;
      to(B.muffle.frequency, 18000 - 16500 * far, 0.2);
    }

    // city
    if (!title) {
      passUpdate(v);
      sirenUpdate();
      signalUpdate();
      footUpdate(p, pause ? 0 : dt);
    } else {
      for (const s of P.pass) to(s.g.gain, 0, 0.2);
      for (const s of P.sir) to(s.g.gain, 0, 0.2);
    }
    trainUpdate(pause ? 0 : dt);
    ambUpdate(pause ? 0 : dt, !!v && !(v.spec && v.spec.bike));
    // v2
    const rdt = pause ? 0 : (dt || G.rawDt || 0.016);
    roomUpdate(p, rdt, pause);
    heliUpdate(rdt);
    vendUpdate(p, rdt);
    // round 3
    if (hitTok < 4) hitTok = Math.min(4, hitTok + rdt * 10);
    if (gruntTok < 4) gruntTok = Math.min(4, gruntTok + rdt * 5);
    alarmUpdate(rdt);
    jumpUpdate(p, pause ? 0 : dt);
    weaponPoll();
    if (KCLK.playing) { ktRead(); if (kt.R) ktPump(); }
    if (countdown > 0) countdown -= rdt;
    if (uiPend) { const u = uiPend; uiPend = null; fxUi(u); }
  } catch (e) { console.error('[audio.update]', e); }
}

/** One-shot effect by name at an optional world position: sfx('crash', {x, z, gain}). Unknown names are ignored. */
export function sfx(name, opts = {}) {
  try {
    if (!ctx || !booted) return;
    const o = opts || {}, x = o.x, z = o.z;
    switch (name) {
      case 'crash': fxCrash(o.impulse || (o.gain || 0.5) * 14, x, z, false); break;
      case 'glass': fxGlass(ctx.currentTime, o.gain || 0.7, x === undefined ? B.sfx : (spatial(x, z) || B.sfx)); break;
      case 'horn': case 'honk': fxHonk(x ?? cam.x, z ?? cam.z, o.vehicle); break;
      case 'door': fxDoor(x, z, !!o.open); break;
      case 'punch': fxPunch(x, z); break;
      case 'hit': fxBodyHit(x ?? cam.x, z ?? cam.z); break;
      case 'step': fxStep(x ?? cam.x, z ?? cam.z, !!o.run); break;
      case 'cash': fxCash(o.amount ?? 1); break;
      case 'pass': case 'fail': case 'start': case 'update': fxMission(name); break;
      case 'blip': bell(ctx.currentTime, 88, 0.25, 0.03); break;
      case 'alert': fxAlert(o.level || 1, true); break;
      case 'busted': case 'wasted': fxSting(name); break;
      case 'jingle': fxJingle(); break;
      // round 3
      case 'swing': fxSwing({ weapon: o.weapon || 'fists', style: o.style, x, z }); break;
      case 'strike': fxHit({ weapon: o.weapon || 'fists', target: o.target || 'ped', x: x ?? cam.x, z: z ?? cam.z, dmg: o.dmg || 25, lethal: !!o.lethal }); break;
      case 'clang': fxClang(ctx.currentTime, x === undefined ? B.sfx : (spatial(x, z) || B.sfx), o.gain || 1); break;
      case 'stick': fxShurikenStick(x ?? cam.x, z ?? cam.z); break;
      case 'land': fxLand(o.h || 1, !!o.roof); break;
      case 'lift': fxLift(); break;
      default: break;
    }
  } catch (e) { console.error('[audio.sfx]', e); }
}

/** Radio: next station (0 = off). Returns {index, name}. */
export function nextStation() {
  try { radioChosen = true; setStation(stationIdx + 1, true); } catch (e) { console.error('[audio.nextStation]', e); }
  return { index: stationIdx, name: STATIONS[stationIdx] };
}

/** Master volume 0..1. */
export function setVolume(v) {
  try {
    volume = clamp(+v || 0, 0, 1);
    if (master) { const t = ctx.currentTime; master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(muted ? 0 : 0.8 * volume, t, 0.05); }
  } catch (e) { console.error('[audio.setVolume]', e); }
}
/** Mute toggle (true = silent). */
export function setMuted(m) {
  try {
    muted = !!m;
    if (master) { const t = ctx.currentTime; master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(muted ? 0 : 0.8 * volume, t, 0.05); }
  } catch (e) { console.error('[audio.setMuted]', e); }
}
/** Debug: context state + live voice counts. */
let meter = null, meterBuf = null;
export function stats() {
  let peak = 0, rms = 0, dc = 0, nan = 0;
  try {
    if (ctx && master) {
      if (!meter) { meter = ctx.createAnalyser(); meter.fftSize = 2048; meterBuf = new Float32Array(2048); (trim || master).connect(meter); }
      meter.getFloatTimeDomainData(meterBuf);
      for (const x of meterBuf) { if (x !== x) nan++; const a = Math.abs(x); if (a > peak) peak = a; rms += x * x; dc += x; }
      rms = Math.sqrt(rms / meterBuf.length); dc /= meterBuf.length;
    }
  } catch (_) { /* */ }
  return { peak: +peak.toFixed(3), rms: +rms.toFixed(3), dc: +dc.toFixed(4), nan, state: ctx ? ctx.state : 'none', oneShots: live, engine: !!eng, station: stationIdx, radioOn: !!rt,
    pass: P.pass ? P.pass.filter(p => p.v).length : 0, sirens: P.sir ? P.sir.filter(s => s.v).length : 0,
    room: roomCur ? roomCur.room.id || roomCur.kind : null, roomMusic: !!(roomCur && roomCur.R), heli: hs.on, boost: boostOn,
    alarm: !!(alarm && alarm.on), karaoke: KCLK.playing, r3: R3 };
}

/** The room kind whose tone is playing (or null). */
export function roomTone() { return roomCur ? roomCur.kind : null; }

/**
 * Karaoke tune (round 3) for venues.js' rhythm game.
 *   playTune('karaoke', {bpm, lead, notes: [{b, m}]}) → true when the song will be heard (then read the clock below and
 *     drop your own beeps); false when sound is off / not started yet (keep your own clock). Without opts (or with no
 *     notes) it plays the built-in song. b = beat counted from the start of the count-in (lead beats), m = midi note; the
 *     guide melody plays exactly these notes, a click on each count-in beat, drums, bass and keys around them.
 *   stopTune(name) → stops it (fades out).
 *   tuneClock('karaoke') (any name string) → seconds since the start of the count-in on the audio clock (what you hear,
 *     output latency taken off), i.e. the same time base as your note.t = b × 60 / bpm; null when no tune runs.
 *   tuneClock() → the clock object {playing, done, bpm, secPerBeat, sec, beat (−countIn…0…length; 0 = first sung bar),
 *     bar, beatInBar, countIn, length, notes}; tuneClock('start') / tuneClock('stop') start / stop the built-in song
 *     (works with sound off too, on performance.now()).
 * The song keeps the clock running after its last note until stopTune / 'stop' (or 30 beats later).
 */
export function tuneClock(cmd) {
  try {
    if (cmd === 'start') { ktStart(); return ktRead(); }
    if (cmd === 'stop') { ktStop(0.4); return ktRead(); }
    const c = ktRead();
    if (typeof cmd === 'string') return c.playing ? c.sec : null;
    return c;
  } catch (e) { console.error('[audio.tuneClock]', e); return typeof cmd === 'string' ? null : KCLK; }
}
export function playTune(name, opts) {
  try {
    if (!ktAudible()) return false;
    ktStart(opts && opts.notes && opts.notes.length ? ktSongFrom(opts) : null);
    return true;
  } catch (e) { console.error('[audio.playTune]', e); return false; }
}
export function stopTune() { try { if (KCLK.playing) ktStop(0.5); } catch (e) { console.error('[audio.stopTune]', e); } }
