// touch.js — on-screen touch controls (Pointer Events, pointerType 'touch' / 'pen').
// Built in JS with its own CSS. Hidden until the first touch; hidden again when a mouse is used.
// It never reads TouchEvent (desktop Chrome has none) and only talks to input.js through `api`:
// PROGRESS NOTES (round 3, hud3) — done: ATTACK (was PUNCH, KeyJ), WEAPON button (KeyQ → action 'weapon') next to it,
// JUMP shows a filling ring while held (holding Space = the higher jump).
// PROGRESS NOTES (round 3.1, feel) — RUN is a tap: it presses ShiftLeft for as long as the finger is down (player.js
// flips the run toggle on the press); the button glows while G.player.runOn is true (also after a reload).
//   api.down(code) / api.up(code)  hold / release a virtual key (refcounted, shows up in input.key/act/actHit)
//   api.look(dx, dy)               add a look delta (pixels) to input.lookX / lookY for this frame
//   api.st                         { x, y, gas, brake } read by input.moveX/moveY/throttle/brake
import { G } from './g.js';

const CSS = `
#yk-touch{position:fixed;inset:0;z-index:6;pointer-events:none;display:none;user-select:none;-webkit-user-select:none;
  -webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none;
  font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;color:#fff}
#yk-touch.on{display:block}
#yk-touch.lq .b{-webkit-backdrop-filter:none;backdrop-filter:none;background:rgba(12,16,28,.5)}
#yk-touch *{box-sizing:border-box;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:none}
#yk-touch .z{position:absolute;top:0;bottom:0;pointer-events:auto;display:none}
#yk-touch .zl{left:0;width:40%;top:40%}
#yk-touch .zr{left:40%;right:0}
#yk-touch[data-s=foot] .z,#yk-touch[data-s=car] .z,#yk-touch[data-s=photo] .z{display:block}
#yk-touch .stk{position:absolute;left:0;top:0;width:128px;height:128px;margin:-64px 0 0 -64px;border-radius:50%;display:none;
  border:1.5px solid rgba(255,255,255,.28);background:radial-gradient(circle,rgba(10,14,24,.18) 0,rgba(10,14,24,.38) 70%);
  box-shadow:0 0 18px rgba(98,240,255,.12) inset;pointer-events:none}
#yk-touch .stk.on{display:block}
#yk-touch .stk i{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;
  background:rgba(235,245,255,.32);border:1.5px solid rgba(255,255,255,.6);box-shadow:0 0 12px rgba(98,240,255,.35)}
#yk-touch .b{position:absolute;pointer-events:auto;display:none;border-radius:50%;width:var(--d);height:var(--d);
  right:calc(var(--r) + env(safe-area-inset-right,0px));bottom:calc(var(--bt) + env(safe-area-inset-bottom,0px));
  background:rgba(12,16,28,.42);border:1.5px solid rgba(255,255,255,.34);
  display:none;align-items:center;justify-content:center;flex-direction:column;line-height:1;
  font-size:12px;font-weight:700;letter-spacing:.08em;text-shadow:0 1px 3px rgba(0,0,0,.8);
  -webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);transition:transform .06s,background .06s}
#yk-touch .b small{display:block;font-size:11px;font-weight:400;letter-spacing:.1em;opacity:.7;margin-top:3px}
#yk-touch .b.dn{background:rgba(98,240,255,.34);border-color:rgba(160,250,255,.95);transform:scale(.93)}
#yk-touch .b.tg{border-color:rgba(255,80,190,.95);box-shadow:0 0 14px rgba(255,80,190,.55)}
#yk-touch .b.hot{border-color:rgba(255,80,190,.7)}
#yk-touch .b.hot.dn{background:rgba(255,80,190,.38)}
#yk-touch[data-s=foot] .b.foot,#yk-touch[data-s=car] .b.car,#yk-touch[data-s=modal] .b.modal,#yk-touch[data-s=photo] .b.photo{display:flex}
#yk-touch[data-s=modal][data-m=list] .b.modal,#yk-touch[data-s=modal][data-m=none] .b.modal,#yk-touch[data-s=modal][data-m=back] .b.modal:not(.bk){display:none}
#yk-touch[data-s=foot] .b.top,#yk-touch[data-s=car] .b.top{display:flex}
#yk-touch[data-s=foot] .b.top.car,#yk-touch[data-s=car] .b.top.foot{display:none}
/* the top row sits just under the HUD's money / heat block: hud.js writes --yk-trb (its bottom edge, px) */
#yk-touch .b.top{--d:46px;font-size:17px;top:var(--yk-trb,96px);bottom:auto}
#yk-touch .b.top small{font-size:11px;margin-top:1px}
#yk-touch .b.lt{right:auto;left:calc(var(--l) + env(safe-area-inset-left,0px))}
#yk-touch .b.tp{bottom:auto;top:calc(var(--t) + env(safe-area-inset-top,0px))}
#yk-touch .b.ar{font-size:20px}
/* round 3: JUMP shows a ring filling while held (held = higher jump); WEAPON is a smaller button next to ATTACK */
#yk-touch .b.jmp::after{content:"";position:absolute;inset:-5px;border-radius:50%;border:2px solid transparent;pointer-events:none}
#yk-touch .b.jmp.dn::after{animation:ykJmpHold .32s linear forwards}
@keyframes ykJmpHold{0%{border-color:rgba(255,80,190,0);transform:scale(.9)}100%{border-color:rgba(255,80,190,.95);transform:scale(1);box-shadow:0 0 12px rgba(255,80,190,.6)}}
#yk-touch .b.wpn{font-size:10px;letter-spacing:.04em}
#yk-touch .b.wpn small{font-size:13px;opacity:.9;margin-top:2px}
#yk-touch .rot{position:absolute;left:50%;top:calc(8px + env(safe-area-inset-top,0px));transform:translateX(-50%);display:none;
  padding:5px 12px;border-radius:14px;background:rgba(10,14,24,.6);border:1px solid rgba(255,255,255,.2);font-size:11px;
  letter-spacing:.08em;white-space:nowrap;opacity:.85;pointer-events:none}
@media (orientation:portrait){
  #yk-touch .rot{display:block}
}
@media (min-height:600px) and (orientation:landscape){ #yk-touch .b:not(.top){transform:scale(1.12);transform-origin:100% 100%} #yk-touch .b.lt{transform-origin:0 100%} }
.yk-padfocus{outline:2px solid #62f0ff !important;outline-offset:3px;box-shadow:0 0 16px rgba(98,240,255,.6) !important}
`;

// [class, label, sub, codes, right, bottom, diameter, extra]
// codes: virtual key codes, or 'gas' / 'brake' / 'run' (= a ShiftLeft tap; the toggle itself lives in player.js)
// Right-hand clusters stay inside 262 × 190 px (foot) / 262 × 162 px (car) of the bottom-right corner, so hud.js can keep
// its prompts between the thumbs and its vehicle panel at the bottom centre.
const BTNS = [
  // on foot
  ['foot jmp', 'JUMP', '跳', ['Space'], 16, 18, 78],      // hold for the higher jump (Space stays down while held)
  ['foot', 'ATTACK', '撃', ['KeyJ'], 106, 26, 66],
  ['foot', 'RUN', '走', ['run'], 184, 20, 58],
  ['foot', 'ENTER', '乗', ['KeyF'], 22, 108, 62],
  ['foot', 'USE', '使', ['KeyE'], 100, 108, 58],
  ['foot wpn', 'WEAPON', '武', ['KeyQ'], 166, 92, 50],      // round 3: next weapon (input action 'weapon')
  // vehicle
  ['car hot', 'GAS', 'アクセル', ['gas'], 14, 12, 86],
  ['car', 'BRAKE', 'ブレーキ', ['brake'], 108, 14, 64],
  ['car', 'HAND', 'サイド', ['Space'], 180, 18, 56],
  ['car hot', 'BOOST', 'ニトロ', ['KeyN'], 22, 106, 60],
  ['car', 'EXIT', '降', ['KeyF'], 96, 94, 52],
  ['car', 'HORN', '♫', ['KeyH'], 158, 86, 46],
  // menus / mini-games while G.modal is set (G.modalTouch: 'pad' default · 'back' · 'list' / 'none' = no buttons)
  ['modal tp lt bk', 'BACK', '戻る', ['Backspace'], 0, 0, 58, { l: 14, t: 14 }],
  ['modal ar lt', '▲', '', ['ArrowUp'], 0, 122, 56, { l: 74 }],
  ['modal ar lt', '◀', '', ['ArrowLeft'], 0, 66, 56, { l: 16 }],
  ['modal ar lt', '▶', '', ['ArrowRight'], 0, 66, 56, { l: 132 }],
  ['modal ar lt', '▼', '', ['ArrowDown'], 0, 10, 56, { l: 74 }],
  ['modal', 'OK', '決定', ['Enter'], 22, 30, 76],
  // photo mode (photo.js draws its own SNAP / filters / EXIT panel): camera up / down; left thumb moves, right drag looks
  ['photo tp lt', '▲', '上', ['KeyR'], 0, 0, 52, { l: 14, t: 62 }],
  ['photo tp lt', '▼', '下', ['KeyF'], 0, 0, 52, { l: 14, t: 122 }],
  // top-right small buttons (a row under the money)
  ['top', '❚❚', '', ['KeyP'], 14, 0, 46],
  ['top', '地', '', ['KeyM'], 66, 0, 46],
  ['top', '◉', '', ['KeyC'], 118, 0, 46],
  ['top car', '♪', '', ['KeyR'], 170, 0, 46],
  ['top foot', '写', '', ['KeyV'], 170, 0, 46],
];

export function createTouch(api) {
  const st = api.st;
  let root = null, stk = null, knob = null, shown = false, state = 'off', runOn = false, runBtn = null, wpnBtn = null;
  const ptr = new Map();        // pointerId → { kind:'stick'|'look'|'btn', el, codes, x0, y0, lx, ly }
  const R = 54;                 // stick throw radius (px)

  function build() {
    if (root) return;
    const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s);
    root = document.createElement('div'); root.id = 'yk-touch'; root.dataset.s = 'off';
    const zl = document.createElement('div'); zl.className = 'z zl'; zl.dataset.z = 'stick';
    const zr = document.createElement('div'); zr.className = 'z zr'; zr.dataset.z = 'look';
    root.append(zl, zr);
    stk = document.createElement('div'); stk.className = 'stk'; knob = document.createElement('i'); stk.appendChild(knob); root.appendChild(stk);
    for (const b of BTNS) {
      const el = document.createElement('div');
      el.className = 'b ' + b[0];
      el.innerHTML = b[1] + (b[2] ? '<small>' + b[2] + '</small>' : '');
      el.style.setProperty('--d', b[6] + 'px'); el.style.setProperty('--r', b[4] + 'px'); el.style.setProperty('--bt', b[5] + 'px');
      if (b[7]) { if (b[7].l != null) el.style.setProperty('--l', b[7].l + 'px'); if (b[7].t != null) el.style.setProperty('--t', b[7].t + 'px'); }
      if (b[0] === 'top') el.style.right = `calc(${b[4]}px + env(safe-area-inset-right,0px))`;
      el._codes = b[3]; el.dataset.z = 'btn';
      if (b[3][0] === 'run') runBtn = el;
      if (b[0].indexOf('wpn') >= 0) wpnBtn = el;
      root.appendChild(el);
    }
    const rot = document.createElement('div'); rot.className = 'rot'; rot.textContent = '↻ 横向きで広く · rotate for a wider view'; root.appendChild(rot);
    document.body.appendChild(root);
    root.addEventListener('pointerdown', onDown, { passive: false });
    root.addEventListener('contextmenu', e => e.preventDefault());
    root.addEventListener('selectstart', e => e.preventDefault());
  }

  function show(on) {
    if (on) build();
    shown = on; api.setTouch(on);
    document.body.classList.toggle('touch', on);
    if (!on) releaseAll();
    sync(true);
  }

  function press(codes, on) {
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 'gas') st.gas = on ? 1 : 0;
      else if (c === 'brake') st.brake = on ? 1 : 0;
      else if (c === 'run') { if (on) api.down('ShiftLeft'); else api.up('ShiftLeft'); }
      else if (on) api.down(c); else api.up(c);
    }
  }
  function syncRun() {   // the glow follows the real toggle (player.js), whichever device flipped it
    const on = !!(G.player && G.player.runOn);
    if (on !== runOn) { runOn = on; if (runBtn) runBtn.classList.toggle('tg', on); }
  }

  function onDown(e) {
    if (e.pointerType === 'mouse') return;
    const t = e.target.closest ? e.target.closest('[data-z]') : null; if (!t) return;
    e.preventDefault();
    try { t.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
    const z = t.dataset.z;
    if (z === 'btn') {
      t.classList.add('dn'); ptr.set(e.pointerId, { kind: 'btn', el: t, codes: t._codes, x0: 0, y0: 0, lx: 0, ly: 0 });
      press(t._codes, true);
    } else if (z === 'stick') {
      for (const p of ptr.values()) if (p.kind === 'stick') return; // one stick thumb at a time
      const W = innerWidth, H = innerHeight;
      const x0 = Math.min(Math.max(e.clientX, 70), W - 70), y0 = Math.min(Math.max(e.clientY, 70), H - 70);
      ptr.set(e.pointerId, { kind: 'stick', el: t, codes: null, x0, y0, lx: e.clientX, ly: e.clientY });
      stk.style.transform = `translate(${x0}px,${y0}px)`; stk.classList.add('on');
      stickTo(e.clientX, e.clientY, x0, y0);
    } else if (z === 'look') {
      ptr.set(e.pointerId, { kind: 'look', el: t, codes: null, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY });
    }
  }
  function stickTo(x, y, x0, y0) {
    let dx = x - x0, dy = y - y0; const m = Math.hypot(dx, dy);
    if (m > R) { dx *= R / m; dy *= R / m; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    let nx = dx / R, ny = -dy / R; const n = Math.hypot(nx, ny);
    if (n < 0.12) { nx = ny = 0; } else { const k = Math.min(1, (n - 0.12) / 0.8) / n; nx *= k; ny *= k; }
    st.x = nx; st.y = ny;
  }
  function onMove(e) {
    const p = ptr.get(e.pointerId); if (!p) return;
    if (p.kind === 'stick') stickTo(e.clientX, e.clientY, p.x0, p.y0);
    else if (p.kind === 'look') { api.look((e.clientX - p.lx) * 1.5, (e.clientY - p.ly) * 1.5); }
    p.lx = e.clientX; p.ly = e.clientY;
  }
  function release(id) {
    const p = ptr.get(id); if (!p) return;
    ptr.delete(id);
    if (p.kind === 'btn') {
      let still = false; for (const q of ptr.values()) if (q.el === p.el) still = true;
      if (!still) { p.el.classList.remove('dn'); press(p.codes, false); }
    } else if (p.kind === 'stick') { st.x = st.y = 0; if (stk) stk.classList.remove('on'); }
  }
  function onUp(e) { release(e.pointerId); }
  function releaseAll() {
    for (const id of [...ptr.keys()]) release(id);
    st.x = st.y = st.gas = st.brake = 0;
  }

  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerup', onUp, true);
  addEventListener('pointercancel', onUp, true);
  addEventListener('lostpointercapture', onUp, true);
  addEventListener('blur', () => releaseAll());
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') { if (!shown) show(true); else if (api.touched) api.touched(); }
    else if (e.pointerType === 'mouse' && shown) show(false);
  }, true);

  function sync(force) {
    if (!root) return;
    const md = G.modal;
    const s = !shown || G.mode !== 'play' || document.body.classList.contains('yk-mapon') ? 'off'
      : md ? (md === 'photo' ? 'photo' : 'modal') : (G.player && G.player.inVehicle) ? 'car' : 'foot';
    const m = s === 'modal' ? String(G.modalTouch || (md === 'challenges' ? 'list' : 'pad')) : '';
    if (m !== root.dataset.m) root.dataset.m = m;
    if (s === state && !force) return;
    if (s === 'off' || state === 'off' || s === 'modal' || s === 'photo' || state === 'photo') releaseAll();
    state = s; root.dataset.s = s; root.classList.toggle('on', s !== 'off');
    root.classList.toggle('lq', !!(G.quality && G.quality.level === 'low'));
  }

  return {
    update() {
      if (!root) return;
      sync(false);
      if (state === 'foot') syncRun();
    },
    get shown() { return shown; },
    get state() { return state; },
    releaseAll,
    show,
  };
}
