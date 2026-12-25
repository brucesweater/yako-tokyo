// input.js — keyboard, mouse (optional pointer lock), gamepad and touch, exposed as game actions.
// PROGRESS NOTES (round 3, hud3) — done: action 'weapon' (Q / pad LT, lead's mapping kept) with LT hysteresis
// (0.55 to press, 0.3 to release). Touch WEAPON button holds KeyQ (touch.js). 'jump' = Space held (variable height).
// PROGRESS NOTES (round 3.1, feel) — 'run' is a toggle now: player.js flips G.player.runOn on actHit('run') (Shift / Ⓑ /
// touch RUN tap); act('run') (held) is no longer read for running. 'boost' (Shift held in a car) unchanged.
import { G } from './g.js';
import { createTouch } from './touch.js';

const BLOCK = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'KeyF', 'Slash', 'Backspace']);
// Standard gamepad: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3, 12 up, 13 down, 14 left, 15 right
// action → [keyboard codes], [gamepad button indices]
const ACTIONS = {
  enter: [['KeyF'], [3]],            // get in / out of a vehicle
  handbrake: [['Space'], [0]],
  jump: [['Space'], [0]],
  run: [['ShiftLeft', 'ShiftRight'], [1]],          // round 3.1: a press toggles run on / off (player.js), never held
  punch: [['KeyJ', 'Mouse0'], [2]],
  horn: [['KeyH'], [10]],
  radio: [['KeyR'], [12]],
  camera: [['KeyC'], [14]],
  lookBack: [['KeyB'], [4]],
  lights: [['KeyL'], [13]],
  job: [['KeyT'], [15]],             // start / stop a side job (taxi, courier)
  accept: [['Enter', 'KeyE'], [0]],  // talk / accept mission / use a spot
  pause: [['Escape', 'KeyP'], [9]],
  map: [['KeyM', 'Tab'], [8]],
  // v2
  boost: [['ShiftLeft', 'ShiftRight', 'KeyN'], [5]],   // nitro while driving (Shift is still run on foot)
  photo: [['KeyV'], [11]],                             // photo mode
  challenges: [['KeyK'], []],                          // challenge list (pause menu on a pad)
  weapon: [['KeyQ'], [6]],                             // round 3: next weapon (on foot, no panel open); attack = punch (J / click / X)
  back: [['KeyQ', 'Backspace'], [1]],                  // leave a venue screen / mini-game (Esc also works: the modal owner reads it raw)
};
const NB = 17;
// review (round 3): Q is both 'weapon' and the map's 'back' — while hud.js's full map is up (body.yk-mapon) the fight
// actions are off, so closing the map with Q / Ⓑ does not also change the weapon.
const MAP_OFF = { weapon: 1, punch: 1, run: 1 };   // round 3.1: + run (Ⓑ closes the map; it must not flip the run toggle)
const mapUp = () => typeof document !== 'undefined' && !!document.body && document.body.classList.contains('yk-mapon');

/** Steering response: small stick moves give a small lock, full stick full lock. */
export function steerCurve(x) { const a = Math.abs(x); return Math.sign(x) * (0.4 * a + 0.6 * a * a * a); }

export function createInput(canvas) {
  const keys = new Set(), hits = new Set();
  let accX = 0, accY = 0, accWheel = 0;
  const pad = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, on: false, btn: new Array(NB).fill(false), prev: new Array(NB).fill(false), index: -1, id: '' };
  const vk = new Map();                         // virtual keys (touch / pad menu arrows): code → hold count
  const tst = { x: 0, y: 0, gas: 0, brake: 0 }; // touch stick + pedals
  let lastPad = -1e9, padAnnounced = false, rumbleT = 0, gpRef = null;
  let device = 'kb';                            // last used: 'kb' | 'pad' | 'touch' (v2.1)
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function vdown(c) { const n = vk.get(c) || 0; vk.set(c, n + 1); if (!keys.has(c)) hits.add(c); keys.add(c); }
  function vup(c) { const n = vk.get(c) || 0; if (n <= 1) { vk.delete(c); keys.delete(c); } else vk.set(c, n - 1); }

  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey) return;
    if (!e.repeat) device = 'kb';
    if (!keys.has(e.code)) hits.add(e.code);
    keys.add(e.code);
    if (BLOCK.has(e.code) && !(e.code === 'Backspace' && e.target && /INPUT|TEXTAREA/.test(e.target.tagName))) e.preventDefault();
  });
  addEventListener('keyup', e => { keys.delete(e.code); vk.delete(e.code); });
  addEventListener('blur', () => { keys.clear(); vk.clear(); });
  canvas.addEventListener('mousedown', e => {
    const c = 'Mouse' + e.button; hits.add(c); keys.add(c);
    if (!input.touch) device = 'kb';
    if (G.mode === 'play' && document.pointerLockElement !== canvas && !input.touch) {
      try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* refused: fine */ }
    }
  });
  addEventListener('mouseup', e => keys.delete('Mouse' + e.button));
  addEventListener('mousemove', e => {
    if (document.pointerLockElement === canvas || keys.has('Mouse2')) { accX += e.movementX || 0; accY += e.movementY || 0; }
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { accWheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });

  // ── gamepad hot-plug ──
  addEventListener('gamepadconnected', e => {
    if (e.gamepad && e.gamepad.mapping === 'standard' && !padAnnounced) { padAnnounced = true; G.toast && G.toast('Controller connected', 'コントローラー接続', 2600); }
  });
  addEventListener('gamepaddisconnected', e => { if (e.gamepad && e.gamepad.index === pad.index) { pad.index = -1; gpRef = null; } });

  function rumble(ms, strong, weak) {
    const a = gpRef && gpRef.vibrationActuator;
    if (!a || !a.playEffect) return;
    try { const p = a.playEffect(a.type || 'dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: strong, weakMagnitude: weak }); if (p && p.catch) p.catch(() => {}); } catch (_) { /* unsupported */ }
  }
  G.on && G.on('crash', d => {
    if (!pad.on || !d || !G.player || d.vehicle !== G.player.inVehicle) return;
    const k = Math.min(1, (d.impulse || 0) / 16);
    rumble(70 + k * 230, 0.25 + 0.75 * k, 0.4 + 0.5 * k);
  });

  // ── gamepad menu navigation (title / pause DOM menus) ──
  let focusEl = null, navHeld = 0, navRepeat = 0;
  function visibleButtons() {
    const out = [], all = document.querySelectorAll('button');
    for (let i = 0; i < all.length; i++) {
      const b = all[i]; if (b.disabled || b.closest('#yk-touch')) continue;
      const r = b.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.right < 0 || r.left > innerWidth) continue;
      const cs = getComputedStyle(b); if (cs.visibility === 'hidden' || +cs.opacity < 0.05 || cs.pointerEvents === 'none') continue;
      out.push(b);
    }
    return out;
  }
  function setFocus(b) {
    if (focusEl && focusEl !== b) focusEl.classList.remove('yk-padfocus');
    focusEl = b; if (!b) return;
    b.classList.add('yk-padfocus'); try { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) { /* */ }
    G.emit && G.emit('ui', { type: 'move' });
  }
  function navigate(dx, dy) {
    const list = visibleButtons(); if (!list.length) { setFocus(null); return; }
    if (!focusEl || !list.includes(focusEl)) { setFocus(list[0]); return; }
    const r0 = focusEl.getBoundingClientRect(), cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    let best = null, bs = 1e9;
    for (const b of list) {
      if (b === focusEl) continue;
      const r = b.getBoundingClientRect(), ox = r.left + r.width / 2 - cx, oy = r.top + r.height / 2 - cy;
      const along = ox * dx + oy * dy; if (along <= 4) continue;
      const side = Math.abs(ox * dy - oy * dx), s = along + side * 2.2;
      if (s < bs) { bs = s; best = b; }
    }
    if (best) setFocus(best);
  }
  function menuPad() {
    if (G.mode !== 'title' && G.mode !== 'pause') { if (focusEl) setFocus(null); navHeld = 0; return; }
    const b = pad.btn;
    let dx = (b[15] ? 1 : 0) - (b[14] ? 1 : 0), dy = (b[13] ? 1 : 0) - (b[12] ? 1 : 0);
    if (!dx && !dy) { if (Math.abs(pad.lx) > 0.5) dx = Math.sign(pad.lx); else if (Math.abs(pad.ly) > 0.5) dy = Math.sign(pad.ly); }
    const dir = dx * 3 + dy;
    if (dir) {
      const t = now();
      if (dir !== navHeld) { navHeld = dir; navRepeat = t + 380; navigate(dx, dy); }
      else if (t > navRepeat) { navRepeat = t + 140; navigate(dx, dy); }
    } else navHeld = 0;
    if (focusEl && b[0] && !pad.prev[0]) {
      if (focusEl.isConnected && visibleButtons().includes(focusEl)) {
        pad.prev[0] = true;          // consumed: hud does not also see 'accept' this frame
        G.emit && G.emit('ui', { type: 'select' });
        focusEl.click();
      } else setFocus(null);
    }
  }

  // ── pad → arrow keys while a modal (venue screen / mini-game) owns the controls ──
  const ARW = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], arwOn = [false, false, false, false];
  function modalArrows() {
    const m = !!G.modal && pad.on, b = pad.btn;
    for (let i = 0; i < 4; i++) {
      const w = m && (b[12 + i] || (i === 0 ? pad.ly < -0.55 : i === 1 ? pad.ly > 0.55 : i === 2 ? pad.lx < -0.55 : pad.lx > 0.55));
      if (w !== arwOn[i]) { arwOn[i] = w; if (w) vdown(ARW[i]); else vup(ARW[i]); }
    }
  }

  function padBtnOk(bi) { return !(G.modal && bi >= 12 && bi <= 15); } // d-pad is arrows inside a modal
  function radial(x, y, dead) {
    const m = Math.hypot(x, y); if (m < dead) return 0;
    return Math.min(1, (m - dead) / (1 - dead)) / m;
  }
  const stickSteer = () => !!(G.player && G.player.inVehicle);

  const input = {
    /** Mouse-look delta for this frame (pixels). Zero when the pointer is not locked / right-dragging. Touch drag + right stick add to it. */
    lookX: 0, lookY: 0, wheel: 0, pad,
    /** true on a touch device once the on-screen controls are showing (v2). */
    touch: false,
    /** v2.1: the device used last — 'kb' (keyboard / mouse) | 'pad' | 'touch'. Prompts name keys / pad buttons / on-screen buttons by it. */
    get device() { return input.touch && touch.state !== 'off' && device !== 'pad' ? 'touch' : device; },
    /** Touch stick / pedals (read-only for others): {x, y, gas, brake}. */
    touchState: tst,
    /** Raw key held, e.g. key('KeyW'). Mouse buttons are 'Mouse0'.. Touch buttons hold virtual keys too. */
    key: c => keys.has(c),
    /** Raw key pressed this frame. */
    hit: c => hits.has(c),
    /** Action held. */
    act(name) {
      const a = ACTIONS[name]; if (!a || (MAP_OFF[name] && mapUp())) return false;
      for (const c of a[0]) if (keys.has(c)) return true;
      if (pad.on) for (const b of a[1]) if (pad.btn[b] && padBtnOk(b)) return true;
      return false;
    },
    /** Action pressed this frame. */
    actHit(name) {
      const a = ACTIONS[name]; if (!a || (MAP_OFF[name] && mapUp())) return false;
      for (const c of a[0]) if (hits.has(c)) return true;
      if (pad.on) for (const b of a[1]) if (pad.btn[b] && !pad.prev[b] && padBtnOk(b)) return true;
      return false;
    },
    /** -1 (left) .. +1 (right): A/D, arrows, left stick, touch stick (curved while driving). */
    moveX() {
      const k = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      if (k) return k;
      const s = pad.lx || tst.x;
      return s && stickSteer() ? steerCurve(s) : s;
    },
    /** -1 (back) .. +1 (forward): W/S, arrows, left stick, touch stick. */
    moveY() { const k = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0); return k || -pad.ly || tst.y; },
    /** 0..1 accelerator: W / up / right trigger / touch GAS. */
    throttle() { return keys.has('KeyW') || keys.has('ArrowUp') ? 1 : Math.max(pad.rt, tst.gas); },
    /** 0..1 brake/reverse: S / down / left trigger / touch BRAKE. */
    brake() { return keys.has('KeyS') || keys.has('ArrowDown') ? 1 : Math.max(pad.lt, tst.brake); },
    /** Pointer locked — also true while touch controls show or a pad was used in the last 3 s (stick moves relative to the camera). */
    locked: () => document.pointerLockElement === canvas || (input.touch && touch.state !== 'off') || (pad.on && now() - lastPad < 3000),
    unlock() { try { document.exitPointerLock(); } catch (_) { /* */ } },
    /** Rumble the pad (if it can): ms, strong 0..1, weak 0..1. */
    rumble,
    /** Called by main.js at the start of every frame. */
    update() {
      input.lookX = accX; input.lookY = accY; input.wheel = accWheel; accX = accY = accWheel = 0;
      // swap button buffers (no allocation)
      const pv = pad.prev; pad.prev = pad.btn; pad.btn = pv;
      let gp = null;
      const list = navigator.getGamepads ? navigator.getGamepads() : null;
      if (list) for (let i = 0; i < list.length; i++) { const p = list[i]; if (p && p.connected && p.mapping === 'standard') { gp = p; break; } }
      pad.on = !!gp; gpRef = gp;
      if (gp) {
        if (pad.index !== gp.index) { pad.index = gp.index; pad.id = gp.id; if (!padAnnounced) { padAnnounced = true; G.toast && G.toast('Controller connected', 'コントローラー接続', 2600); } }
        const ax = gp.axes;
        const kl = radial(ax[0] || 0, ax[1] || 0, 0.15); pad.lx = (ax[0] || 0) * kl; pad.ly = (ax[1] || 0) * kl;
        const kr = radial(ax[2] || 0, ax[3] || 0, 0.15); pad.rx = (ax[2] || 0) * kr; pad.ry = (ax[3] || 0) * kr;
        const bs = gp.buttons; let any = pad.lx || pad.ly || pad.rx || pad.ry;
        for (let i = 0; i < NB; i++) { const v = !!(bs[i] && bs[i].pressed); pad.btn[i] = v; if (v) any = true; }
        pad.lt = bs[6] ? bs[6].value : 0; pad.rt = bs[7] ? bs[7].value : 0;
        if (pad.lt < 0.04) pad.lt = 0; if (pad.rt < 0.04) pad.rt = 0;
        // round 3: LT is also 'weapon' (next weapon on foot) — a real pull with hysteresis, so a resting finger never cycles
        if (bs[6]) pad.btn[6] = pad.lt > (pad.prev[6] ? 0.3 : 0.55);
        if (any || pad.lt || pad.rt) { lastPad = now(); device = 'pad'; }
        input.lookX += pad.rx * Math.abs(pad.rx) * 16 + pad.rx * 4; input.lookY += pad.ry * Math.abs(pad.ry) * 11 + pad.ry * 3;
        // light rumble while nitro burns
        const fx = G.fx;
        if (fx && fx.boost > 0 && G.player && G.player.inVehicle) { const t = now(); if (t > rumbleT) { rumbleT = t + 200; rumble(220, 0.08, 0.22 + 0.2 * fx.boost); } }
      } else { pad.lx = pad.ly = pad.rx = pad.ry = pad.lt = pad.rt = 0; pad.btn.fill(false); if (device === 'pad') device = input.touch ? 'touch' : 'kb'; }
      try { menuPad(); modalArrows(); } catch (_) { /* menus are optional */ }
      touch.update();
    },
    /** Called by main.js at the end of every frame. */
    endFrame() { hits.clear(); },
    /** Test helper: press(code) for one frame / hold(code,bool). */
    press(c) { hits.add(c); keys.add(c); setTimeout(() => keys.delete(c), 0); },
    hold(c, on = true) { if (on) { if (!keys.has(c)) hits.add(c); keys.add(c); } else keys.delete(c); },
    /** v2.1: press a virtual key for a moment (a tapped on-screen prompt): actHit() sees it next frame, act() for ~ms. */
    tap(c, ms = 90) { vdown(c); setTimeout(() => vup(c), ms); },
    /** Show / hide the touch overlay by hand (tests, settings). */
    showTouch(on = true) { touch.show(!!on); },
  };

  const touch = createTouch({
    st: tst,
    down: vdown, up: vup,
    look(dx, dy) { accX += dx; accY += dy; },
    setTouch(on) { input.touch = on; if (on) { input.unlock(); device = 'touch'; } else if (device === 'touch') device = 'kb'; },
    touched() { device = 'touch'; },
  });
  input.touchUI = touch;
  return input;
}
