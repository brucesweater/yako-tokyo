// hud.js — title screen, HUD, minimap, big map, pause menu, banners and overlays. DOM + CSS inside G.ui (#ui).
// Visual identity "night signage": thin neon-outline accents, vertical Japanese labels, paper-lantern heat icons.
// Everything updates the DOM only when a value changes. Laid out for 1280×720 / 1366×768 / 900×600 laptops, phones in
// landscape (844×390, touch) and tablets (1024×768, touch); safe-area insets respected.
//
// ── Shared UI kit for other modules' panels (venues, mini-games, activities …) ──────────────────────────────────────
// The HUD stylesheet defines these classes; any module can build its own DOM inside G.ui with them and get the same
// look, sizes, touch targets, safe-area insets and gamepad focus ring for free:
//   .yk-panel            centred card (add .on to show; .sm 440 px · default 640 px · .lg 900 px wide). Clears the
//                        HUD, the safe areas and (on touch) the thumbs. Put it straight inside G.ui.
//     .yk-ph             header row: <b class="k">漢</b> big kanji · <span class="t">TITLE</span> · <span class="c">right</span>
//     .yk-pb             body: scrolls by itself (touch drag, wheel, gamepad right stick) — also .yk-scroll anywhere
//     .yk-pf             footer row: hints + buttons (pushes buttons to the right)
//   .yk-item             a <button> row in a list: <b class="nm">Name <small class="jp">名</small></b> <span class="ds">desc</span>
//                        <span class="yk-price">¥900</span>; states .sel (cursor) · .owned · .locked / [disabled]
//   .yk-price.no         a price the player cannot afford (red)
//   .yk-pbtn             a panel button (≥ 44 px on touch) · .pri primary (magenta) · .back
//   .yk-kbonly / .yk-padonly / .yk-touchonly   shown only for the device the player is using (keyboard / pad / touch)
//   kbd                  a key name; inside .yk-relabel, .ya-prompt, .yk-prompt and .yk-hint the HUD rewrites it to
//                        the pad button or the on-screen button name for the device in use (E → Ⓐ / USE 使 …)
//   [data-key="KeyE"]    on touch, tapping any element inside G.ui with this attribute presses that key (and any
//                        .yk-tapkey / .ya-prompt element presses the key named by its first <kbd>)
// While G.modal is set: #ui gets class .modal and data-modal="<id>", <body> gets .yk-modal; the HUD hides its prompt,
// hints, tips, objective, minimap and vehicle panel (money stays: shops need it). Set G.modalTouch = 'pad' (default:
// BACK + arrows + OK on touch) | 'back' (BACK only) | 'list' / 'none' (no on-screen buttons: your panel has its own).
// The gamepad focus ring (.yk-padfocus) walks visible <button>s in the title and pause menus; in a modal the d-pad
// arrives as arrow keys, Ⓐ as Enter / accept, Ⓑ as 'back'.
// Exports added in v2.1: tapKey(code), keyLabel(name) → label for the current device, device() → 'kb'|'pad'|'touch',
// setPrompt(html|null, code?) (a prompt line owned by another module; shown when the HUD has none of its own).
//
// PROGRESS NOTES (round 3, hud3) — done: weapon slot (.yk-wpn: own line icons, jp + en name, shuriken ammo, strip on
// Q / LT / weapon change), health that reads in a fight (thicker bar, trailing ghost, red edge when hurt, pulse below
// 25 %, medkit count), NPC tags (.yk-tag: thin health bar over the ped hit for 2 s, status words on 'peddown' /
// 'peddead'), hit markers on 'hit', 'crime' toasts when seen, Tokyo Tower icon + name on both maps (plaza + legs baked
// into the map for block kind 'T'), icons for the ten new rooms + tower rooms (unknown kinds → ROOM_DEF), blip type
// 'weapon', G.player.scanner / radar / medkits, tower deck height (.yk-alt), controls lists + 'fight' tip.
// Reads (all optional): combat.WEAPONS / owns / ammo, G.combat, activities.TRAPS, tower.TOWER, layout.TOWER_SITE / POI.tower.
// PROGRESS NOTES (round 3.1, feel) — run toggle: a quiet 走 RUN mark by the weapon slot while G.player.runOn (on foot,
// not on touch: the RUN button glows there), controls lists + foot tip say "run on / off", one-time 'run' tip for players
// who saw the old foot line. Calmer hit feedback: red edge (70px .42 → 46px .26, 0.32 s → 0.22 s), hit markers smaller and
// shorter (0.30 s → 0.22 s), status words smaller and shorter (12 px → 11 px, 2.6 s → 1.8 s).
import { G } from '../core/g.js';
import {
  XROADS, ZROADS, BLOCKS, PARKING, POI, BOUND, PERIM, RAIL, SW, SCRAMBLE, DISTRICTS, roadAt, districtAt,
} from '../world/layout.js';
import * as layout from '../world/layout.js';
import * as buildings from '../world/buildings.js';
import { rng, clamp, lerp, damp, dampAngle } from '../core/util.js';
import * as env from '../render/env.js';
import * as audio from './audio.js';
import * as missions from './missions.js';
import * as police from './police.js';
import * as player from '../entities/player.js';
import * as tower from '../world/tower.js';
import * as combat from './combat.js';
import * as activities from './activities.js';

// ───────────────────────── small helpers ─────────────────────────
const fn = (mod, name) => (mod && typeof mod[name] === 'function' ? mod[name] : null);
function call(mod, name, ...a) { const f = fn(mod, name); if (!f) return undefined; try { return f(...a); } catch (e) { console.warn('[hud] ' + name, e); return undefined; } }
function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}
function txt(e, v) { v = v == null ? '' : String(v); if (e._t !== v) { e._t = v; e.textContent = v; } }
function htm(e, v) { if (e._h !== v) { e._h = v; e.innerHTML = v; } }
function on(e, flag, cls = 'on') { flag = !!flag; const k = '_c_' + cls; if (e[k] !== flag) { e[k] = flag; e.classList.toggle(cls, flag); } }
function sty(e, prop, v) { const k = '_s_' + prop; if (e[k] !== v) { e[k] = v; e.style[prop] = v; } }
const yen = n => '¥' + Math.round(Math.abs(n)).toLocaleString('en-US');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// persistence goes through G.store (the artifact frame blocks localStorage; G.store falls back to memory)
const store = {
  get(k, d) { try { const v = G.store ? G.store.get('hud.' + k, null) : null; return v == null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { if (G.store) G.store.set('hud.' + k, v); } catch (_) { /* */ } },
};

// ───────────────────────── style ─────────────────────────
const F_LAT = '"Jost","Avenir Next","Futura","Segoe UI",system-ui,sans-serif';
const F_JP = '"Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
const F_MIN = '"Shippori Mincho","Hiragino Mincho ProN","Noto Serif CJK JP","Noto Serif JP","Yu Mincho",serif';
const F_BRUSH = '"Yuji Syuku","Shippori Mincho","Hiragino Mincho ProN","Noto Serif JP","Yu Mincho",serif';

const CSS = `
#ui{--mm:200px;--cy:#62f0ff;--mg:#ff4fa8;--am:#ffc46b;--rd:#ff4a3a;--ink:rgba(8,10,16,.62);--ln:rgba(255,255,255,.22);
  font-family:${F_LAT};color:#eef1f8;text-shadow:0 1px 3px rgba(0,0,0,.55);-webkit-font-smoothing:antialiased}
#ui *{box-sizing:border-box}
#ui .jp{font-family:${F_JP}}
#ui .min{font-family:${F_MIN}}
#ui .vert{writing-mode:vertical-rl;text-orientation:upright}
#ui button,#ui input{pointer-events:auto;font-family:inherit}
.yk-hud{position:absolute;inset:0;opacity:0;transition:opacity .8s}
.yk-hud.on{opacity:1}
.yk-hud.off{opacity:0!important;visibility:hidden}

/* top right: clock, money, lanterns */
.yk-tr{position:absolute;top:calc(22px + env(safe-area-inset-top,0px));right:calc(28px + env(safe-area-inset-right,0px));display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.yk-clock{display:flex;align-items:center;gap:8px;font-size:15px;letter-spacing:.18em;color:rgba(238,241,248,.78);font-weight:400}
.yk-clock svg{width:18px;height:18px;opacity:.85}
.yk-money{font-size:34px;font-weight:300;letter-spacing:.04em;font-variant-numeric:tabular-nums;line-height:1.05;position:relative}
.yk-money b{font-weight:300;color:var(--am);margin-right:4px;font-size:.78em}
.yk-pops{position:absolute;right:100%;margin-right:16px;top:8px;width:260px;height:0}
.yk-pop{position:absolute;right:0;top:0;font-size:19px;font-weight:400;letter-spacing:.05em;animation:ykPop 2.2s ease-out forwards;white-space:nowrap}
.yk-pop.plus{color:#8dffb8}.yk-pop.minus{color:#ff8a80}
.yk-pop small{font-size:11px;letter-spacing:.2em;opacity:.7;margin-left:8px}
@keyframes ykPop{0%{opacity:0;transform:translateY(-6px)}12%{opacity:1;transform:translateY(4px)}75%{opacity:1}100%{opacity:0;transform:translateY(34px)}}
.yk-heat{margin-top:8px;position:relative;display:flex;gap:9px;padding:0 4px;height:40px;transition:opacity .6s}
.yk-heat::before{content:"";position:absolute;left:-6px;right:-6px;top:1px;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35) 12%,rgba(255,255,255,.35) 88%,transparent);transform:rotate(-1deg)}
.yk-heat.idle{opacity:.38}
.yk-lan{position:relative;width:17px;height:40px}
.yk-lan i{position:absolute;left:8px;top:1px;width:1px;height:6px;background:rgba(255,255,255,.4)}
.yk-lan s{position:absolute;left:4px;width:9px;height:3px;background:#1a1a1f;border:1px solid rgba(255,255,255,.25);border-radius:1px}
.yk-lan s.t{top:7px}.yk-lan s.b{top:33px}
.yk-lan u{position:absolute;left:0;top:9px;width:17px;height:25px;border-radius:50%/46%;border:1px solid rgba(255,140,120,.32);
  background:repeating-linear-gradient(0deg,rgba(255,255,255,0) 0 3px,rgba(255,255,255,.07) 3px 4px);transition:box-shadow .3s}
.yk-lan em{position:absolute;left:0;top:13px;width:17px;text-align:center;font-style:normal;font-size:9px;font-family:${F_MIN};color:rgba(255,190,170,.28)}
.yk-lan.lit u{border-color:rgba(255,200,170,.8);
  background:repeating-linear-gradient(0deg,rgba(90,0,0,0) 0 3px,rgba(90,0,0,.28) 3px 4px),radial-gradient(ellipse at 50% 42%,#fff0c8 0%,#ffa060 22%,#f0331f 55%,#8e0b10 100%);
  box-shadow:0 0 10px rgba(255,70,40,.85),0 0 26px rgba(255,40,20,.45);animation:ykFlick 3.1s infinite}
.yk-lan.lit em{color:rgba(60,0,0,.75)}
.yk-lan.lit:nth-child(2) u{animation-delay:-.7s}.yk-lan.lit:nth-child(3) u{animation-delay:-1.9s}.yk-lan.lit:nth-child(4) u{animation-delay:-1.2s}.yk-lan.lit:nth-child(5) u{animation-delay:-2.5s}
.yk-lan.ign u{animation:ykIgnite .9s steps(1,end),ykFlick 3.1s .9s infinite}
.yk-heat.evade .yk-lan.lit u{animation:ykBlink .8s infinite}
@keyframes ykFlick{0%,100%{filter:brightness(1)}41%{filter:brightness(1)}43%{filter:brightness(.72)}45%{filter:brightness(1.08)}47%{filter:brightness(.86)}49%,80%{filter:brightness(1)}82%{filter:brightness(.92)}}
@keyframes ykIgnite{0%{filter:brightness(.2)}15%{filter:brightness(1.3)}25%{filter:brightness(.3)}40%{filter:brightness(1.1)}55%{filter:brightness(.5)}70%{filter:brightness(1.25)}}
@keyframes ykBlink{0%,100%{filter:brightness(1.1)}50%{filter:brightness(.25) saturate(.5)}}
.yk-heatwhy{font-size:11px;letter-spacing:.24em;color:#ffb3a6;text-transform:uppercase;height:14px;margin-top:2px;opacity:0;transition:opacity .4s}
.yk-heatwhy.on{opacity:.9}
.yk-cats{display:flex;align-items:center;gap:7px;margin-top:4px;font-size:13px;letter-spacing:.14em;color:#ffd77a;opacity:0;transform:translateX(6px);transition:opacity .6s,transform .6s;font-variant-numeric:tabular-nums}
.yk-cats.on{opacity:.92;transform:none}
.yk-cats svg{width:15px;height:15px;filter:drop-shadow(0 0 4px rgba(255,190,80,.7))}
.yk-cats.bump{animation:ykCatBump .9s ease-out}
.yk-cats.all{color:#fff1c2;text-shadow:0 0 8px rgba(255,200,90,.85)}
@keyframes ykCatBump{0%{transform:scale(1.35);color:#fff}100%{transform:none}}
.yk-style{position:absolute;right:0;bottom:100%;margin-bottom:6px;height:46px;width:260px;pointer-events:none}
.yk-style .d{position:absolute;right:0;bottom:22px;font-size:20px;letter-spacing:.08em;font-variant-numeric:tabular-nums;opacity:0;transform:translateY(4px);transition:opacity .25s,transform .25s;white-space:nowrap}
.yk-style .d.on{opacity:1;transform:none}
.yk-style .d span{font-family:${F_JP};font-size:14px;letter-spacing:.3em;margin-right:8px;color:var(--mg);text-shadow:0 0 8px rgba(255,79,168,.8)}
.yk-style .d.bank{color:#ffd77a;text-shadow:0 0 10px rgba(255,200,90,.7)}
.yk-style .d.bank span{color:#ffd77a;text-shadow:0 0 8px rgba(255,200,90,.8)}
.yk-style .d.lost{color:#ff8a80}.yk-style .d.lost span{color:#ff8a80;text-shadow:none}
.yk-style .n{position:absolute;right:0;bottom:0;font-family:${F_JP};font-size:13px;letter-spacing:.2em;color:var(--cy);text-shadow:0 0 8px rgba(98,240,255,.8);opacity:0;white-space:nowrap}
.yk-style .n.on{animation:ykNear 1.3s ease-out forwards}
@keyframes ykNear{0%{opacity:0;transform:translateX(10px)}15%{opacity:1;transform:none}75%{opacity:1}100%{opacity:0;transform:translateY(-8px)}}

/* top left: objective */
.yk-obj{position:absolute;top:calc(24px + env(safe-area-inset-top,0px));left:calc(28px + env(safe-area-inset-left,0px));display:flex;gap:12px;max-width:min(380px,calc(50vw - 236px));min-width:200px;opacity:0;transform:translateX(-10px);transition:opacity .5s,transform .5s;padding:6px 26px 8px 0;background:linear-gradient(90deg,rgba(5,6,10,.66),rgba(5,6,10,.46) 70%,transparent);text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.7)}
.yk-obj.on{opacity:1;transform:none}
.yk-obj .tag{font-size:12px;letter-spacing:.35em;color:var(--mg);border-right:1px solid var(--mg);padding-right:6px;box-shadow:1px 0 6px -2px var(--mg);font-family:${F_JP}}
.yk-obj .body{padding:2px 0}
.yk-obj .tt{font-size:12px;letter-spacing:.28em;text-transform:uppercase;color:rgba(255,255,255,.62)}
.yk-obj .tx{font-size:17px;line-height:1.35;margin-top:4px;font-weight:400}
.yk-obj .meta{display:flex;gap:16px;margin-top:6px;font-size:14px;letter-spacing:.1em;font-variant-numeric:tabular-nums;color:var(--cy)}
.yk-obj .meta .warn{color:#ff8170}

/* bottom left: minimap */
.yk-mm{position:absolute;left:calc(26px + env(safe-area-inset-left,0px));bottom:calc(24px + env(safe-area-inset-bottom,0px));width:var(--mm)}
.yk-mm canvas{display:block;width:var(--mm);height:var(--mm)}
.yk-road{margin-top:8px;font-size:13px;letter-spacing:.08em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .5s;color:rgba(238,241,248,.85)}
.yk-road .jp{font-size:14px;margin-right:8px}
.yk-road small{font-size:11px;letter-spacing:.2em;text-transform:uppercase;opacity:.6}
.yk-hp{position:absolute;left:calc(26px + env(safe-area-inset-left,0px));bottom:calc(var(--mm) + 58px + env(safe-area-inset-bottom,0px));width:var(--mm);opacity:0;transition:opacity .6s}
.yk-hp.on{opacity:1}
.yk-hp .lb{display:flex;justify-content:space-between;font-size:11px;letter-spacing:.3em;opacity:.7;margin-bottom:4px}
.yk-bar{height:3px;background:rgba(255,255,255,.14);position:relative;overflow:hidden}
.yk-bar b{position:absolute;left:0;top:0;bottom:0;width:100%;background:#e9f4ff;box-shadow:0 0 6px rgba(200,230,255,.8);transform-origin:left;transition:transform .35s,background .35s}
.yk-bar.low b{background:#ff5a48;box-shadow:0 0 8px rgba(255,80,60,.9)}

/* district */
.yk-dist{position:absolute;right:44px;top:50%;transform:translateY(-50%);display:flex;flex-direction:row-reverse;align-items:flex-start;gap:10px;opacity:0;transition:opacity 1.2s}
.yk-dist.on{opacity:1}
.yk-dist .k{font-family:${F_MIN};font-weight:600;font-size:54px;letter-spacing:.12em;line-height:1;color:#fff;text-shadow:0 0 18px rgba(98,240,255,.35),0 2px 8px rgba(0,0,0,.6)}
.yk-dist .r{writing-mode:vertical-rl;font-size:12px;letter-spacing:.5em;text-transform:uppercase;color:var(--cy);border-left:1px solid rgba(98,240,255,.6);padding-left:6px;margin-top:6px}

/* bottom right: vehicle */
.yk-veh{position:absolute;right:calc(30px + env(safe-area-inset-right,0px));bottom:calc(26px + env(safe-area-inset-bottom,0px));text-align:right;opacity:0;transform:translateY(8px);transition:opacity .45s,transform .45s}
.yk-veh.on{opacity:1;transform:none}
.yk-veh .name{font-size:12px;letter-spacing:.3em;text-transform:uppercase;opacity:0;transition:opacity .6s;height:18px}
.yk-veh .name.on{opacity:.85}
.yk-veh .name .jp{font-size:15px;letter-spacing:.2em;margin-right:10px;text-transform:none}
.yk-veh .radio{font-size:12px;letter-spacing:.28em;color:var(--cy);opacity:0;transition:opacity .5s;height:18px;text-transform:uppercase}
.yk-veh .radio.on{opacity:1}
.yk-veh .row{display:flex;align-items:flex-end;justify-content:flex-end;gap:12px}
.yk-spd{font-size:76px;font-weight:300;line-height:.9;font-variant-numeric:tabular-nums;letter-spacing:-.01em;min-width:3ch;text-align:right;transition:color .2s,text-shadow .2s}
.yk-unit{font-size:11px;letter-spacing:.32em;opacity:.6;margin-bottom:9px;writing-mode:vertical-rl}
.yk-gear{width:34px;height:42px;border:1px solid var(--cy);box-shadow:0 0 8px -2px var(--cy),inset 0 0 8px -4px var(--cy);display:grid;place-items:center;font-size:22px;font-weight:400;margin-bottom:6px}
.yk-gear.r{border-color:var(--rd);box-shadow:0 0 8px -2px var(--rd);color:#ffb0a6}
.yk-veh .dmg{width:190px;margin:10px 0 0 auto}
.yk-veh .dmg .lb{display:flex;justify-content:space-between;font-size:11px;letter-spacing:.3em;opacity:.65;margin-bottom:4px}

/* first-minute tips */
.yk-tip{position:absolute;left:50%;bottom:26px;transform:translate(-50%,6px);display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px 8px;font-size:14px;letter-spacing:.05em;opacity:0;transition:opacity .4s,transform .4s;white-space:nowrap;max-width:min(760px,calc(100vw - 540px));box-sizing:border-box;
  padding:7px 18px;background:linear-gradient(90deg,transparent,rgba(5,6,10,.5) 15%,rgba(5,6,10,.5) 85%,transparent)}
.yk-tip.on{opacity:1;transform:translate(-50%,0)}
.yk-tip kbd{font-family:${F_LAT};font-size:12px;min-width:22px;height:22px;padding:0 5px;display:grid;place-items:center;border:1px solid var(--cy);border-radius:3px;box-shadow:0 0 8px -3px var(--cy)}
.yk-tip .sep{opacity:.35;margin:0 6px}
.yk-tip .jp{color:var(--am)}
.yk-btn.yk-newg{font-size:11px;padding:8px 0;letter-spacing:.2em;white-space:nowrap;border-color:rgba(255,255,255,.35);opacity:.75;width:240px}
.yk-btn.yk-newg.arm{border-color:var(--rd);color:#ffb0a6;opacity:1;box-shadow:0 0 12px -3px var(--rd)}
/* arrest warning */
.yk-bust{position:absolute;left:50%;bottom:206px;transform:translateX(-50%);text-align:center;opacity:0;transition:opacity .2s;pointer-events:none;text-shadow:0 1px 3px rgba(0,0,0,.9)}
.yk-bust.on{opacity:1}
.yk-bust .t{font-size:13px;letter-spacing:.22em;text-transform:uppercase;color:#cfdcff}
.yk-bust .t b{font-family:${F_JP};font-weight:700;margin-right:10px;letter-spacing:.1em;color:#fff}
.yk-bust .yk-bar{width:220px;margin:6px auto 0}
.yk-bust .yk-bar b{background:#8fb0ff;box-shadow:0 0 8px rgba(120,160,255,.9);transition:none}
/* prompt, subtitles, toasts */
.yk-prompt{position:absolute;left:50%;bottom:160px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;font-size:15px;letter-spacing:.06em;opacity:0;transition:opacity .25s;white-space:nowrap}
.yk-prompt.on{opacity:1}
.yk-prompt kbd{font-family:${F_LAT};font-size:13px;min-width:26px;height:26px;padding:0 6px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.75);border-radius:4px;box-shadow:0 0 8px -2px rgba(255,255,255,.6)}
.yk-sub{position:absolute;left:50%;bottom:100px;transform:translateX(-50%);width:max-content;max-width:min(760px,calc(100vw - 560px));text-align:center;font-size:19px;line-height:1.45;opacity:0;transition:opacity .3s;background:linear-gradient(90deg,transparent,rgba(5,6,10,.55) 18%,rgba(5,6,10,.55) 82%,transparent);padding:6px 60px}
.yk-sub.on{opacity:1}
.yk-sub b{font-weight:600;color:var(--am);margin-right:10px;font-size:15px;letter-spacing:.12em}
.yk-toasts{position:absolute;left:50%;top:26px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(460px,34vw)}
.yk-toasts.off{visibility:hidden}
.yk-toasts.hold{opacity:0;transition:opacity .2s}
.yk-toast{background:var(--ink);border-top:1px solid rgba(98,240,255,.55);padding:9px 22px 10px;text-align:center;font-size:16px;letter-spacing:.03em;animation:ykToastIn .35s ease-out;transition:opacity .45s,transform .45s;backdrop-filter:blur(3px)}
.yk-toast small{display:block;font-size:12px;letter-spacing:.12em;opacity:.7;margin-top:3px}
.yk-toast.out{opacity:0;transform:translateY(-6px)}
@keyframes ykToastIn{from{opacity:0;transform:translateY(-8px)}}

/* mission banners */
.yk-mstart{position:absolute;left:50%;top:34%;transform:translateX(-50%);display:flex;align-items:center;gap:18px;opacity:0;transition:opacity .6s}
.yk-mstart.on{opacity:1}
.yk-mstart .k{font-family:${F_BRUSH};font-size:44px;line-height:1;color:var(--mg);text-shadow:0 0 16px rgba(255,79,168,.6)}
.yk-mstart .t{font-size:26px;letter-spacing:.18em;text-transform:uppercase;font-weight:400}
.yk-mstart .x{font-size:14px;letter-spacing:.06em;opacity:.8;margin-top:4px;max-width:440px}
.yk-mstart .bar{width:1px;align-self:stretch;background:var(--mg);box-shadow:0 0 8px var(--mg)}
.yk-slab{position:absolute;left:50%;top:44%;display:flex;align-items:stretch;gap:0;transform:translate(calc(-50% + 60px),-50%);opacity:0;transition:transform .7s cubic-bezier(.2,.9,.25,1),opacity .5s}
.yk-slab.on{transform:translate(-50%,-50%);opacity:1}
.yk-slab .s{background:linear-gradient(180deg,#14100e,#0b0a0c);border:1px solid rgba(255,255,255,.12);padding:22px 16px;position:relative;box-shadow:0 10px 40px rgba(0,0,0,.6)}
.yk-slab .s::after{content:"";position:absolute;inset:6px;border:1px solid rgba(255,255,255,.08)}
.yk-slab .s .k{font-family:${F_BRUSH};font-size:78px;line-height:1.05;writing-mode:vertical-rl;color:#fff;letter-spacing:.06em}
.yk-slab.pass .s .k{text-shadow:0 0 22px rgba(255,196,107,.55)}
.yk-slab.fail .s .k{color:#ff6a58;text-shadow:0 0 22px rgba(255,60,40,.55)}
.yk-slab .seal{position:absolute;left:-12px;bottom:18px;width:30px;height:30px;border:2px solid #d8392b;color:#e8463a;font-family:${F_MIN};font-size:13px;display:grid;place-items:center;transform:rotate(-8deg);background:rgba(20,8,8,.6);text-shadow:none}
.yk-slab .info{padding:26px 22px;display:flex;flex-direction:column;justify-content:flex-end;max-width:300px}
.yk-slab .info .h{font-size:13px;letter-spacing:.42em;text-transform:uppercase;opacity:.7}
.yk-slab .info .t{font-size:22px;letter-spacing:.08em;margin-top:6px}
.yk-slab .info .x{font-size:14px;opacity:.75;margin-top:6px;line-height:1.4}
.yk-slab .info .rw{font-size:34px;font-weight:300;color:#8dffb8;margin-top:10px;font-variant-numeric:tabular-nums}

/* busted / down overlays */
.yk-over{position:absolute;inset:0;display:grid;place-items:center;opacity:0;visibility:hidden;transition:opacity .9s,visibility 0s .9s}
.yk-over.on{opacity:1;visibility:visible;transition:opacity .9s}
.yk-over .vig{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(0,0,0,.1) 25%,rgba(0,0,0,.85) 100%)}
.yk-over.busted .vig{background:radial-gradient(ellipse at center,rgba(10,20,60,.15) 20%,rgba(4,6,20,.9) 100%)}
.yk-over.wasted .vig{background:radial-gradient(ellipse at center,rgba(60,0,0,.12) 20%,rgba(16,0,0,.9) 100%);backdrop-filter:grayscale(.85)}
.yk-over .blk{position:absolute;inset:0;background:#000;opacity:0;transition:opacity 1.4s}
.yk-over.dark .blk{opacity:1}
.yk-over .c{position:relative;display:flex;align-items:center;gap:28px;transform:scale(1.06);transition:transform 3s ease-out}
.yk-over.on .c{transform:scale(1)}
.yk-over .k{font-family:${F_BRUSH};font-size:120px;line-height:1.02;writing-mode:vertical-rl;letter-spacing:.08em}
.yk-over.busted .k{color:#dfe8ff;text-shadow:0 0 30px rgba(110,150,255,.6)}
.yk-over.wasted .k{color:#ff5b4a;text-shadow:0 0 30px rgba(255,40,30,.55)}
.yk-over .e{display:flex;flex-direction:column;gap:8px}
.yk-over .e b{font-size:20px;letter-spacing:.6em;font-weight:400}
.yk-over .e span{font-size:13px;letter-spacing:.2em;opacity:.65}
.yk-over.busted .e b{color:#a9bfff}.yk-over.wasted .e b{color:#ff9b8f}

/* side-job hint (one line under the action prompt) */
.yk-hint{position:absolute;left:50%;bottom:126px;transform:translateX(-50%);font-size:13px;letter-spacing:.07em;padding:6px 14px;border-radius:3px;background:rgba(6,8,14,.62);border-left:2px solid var(--am,#ffb347);opacity:0;transition:opacity .3s;white-space:nowrap;pointer-events:none}
.yk-hint.on{opacity:1}
/* ending card */
.yk-end{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;opacity:0;visibility:hidden;transition:opacity 1.6s,visibility 0s 1.6s;background:radial-gradient(ellipse at center,rgba(4,5,10,.55) 0%,rgba(2,2,6,.88) 100%)}
.yk-end.on{opacity:1;visibility:visible;transition:opacity 1.6s}
.yk-end .c{display:flex;align-items:center;gap:34px;transform:translateY(10px);transition:transform 6s ease-out}
.yk-end.on .c{transform:none}
.yk-end .k{font-family:${F_BRUSH};font-size:110px;line-height:1.02;writing-mode:vertical-rl;color:#fff;letter-spacing:.08em;text-shadow:0 0 28px rgba(255,79,168,.55)}
.yk-end .bar{width:1px;align-self:stretch;background:var(--mg,#ff4fa8);box-shadow:0 0 8px var(--mg,#ff4fa8)}
.yk-end .t{font-size:34px;letter-spacing:.5em;font-weight:300}
.yk-end .t .o{position:relative}.yk-end .t .o::before{content:"";position:absolute;left:.1em;width:.62em;top:-.06em;height:2px;background:currentColor}
.yk-end .s{font-size:13px;letter-spacing:.42em;color:#62f0ff;margin-top:6px}
.yk-end .l{font-size:14px;letter-spacing:.06em;opacity:.8;margin-top:22px;line-height:1.7;max-width:460px}
.yk-end .f{font-size:11px;letter-spacing:.3em;opacity:.5;margin-top:22px;text-transform:uppercase}

/* big map */
.yk-map{position:absolute;inset:0;background:rgba(3,4,8,.82);display:flex;align-items:center;justify-content:center;gap:28px;opacity:0;visibility:hidden;transition:opacity .3s,visibility 0s .3s}
.yk-map.on{opacity:1;visibility:visible;transition:opacity .3s}
.yk-map canvas{border:1px solid rgba(98,240,255,.35);box-shadow:0 0 30px -10px rgba(98,240,255,.5)}
.yk-map .side{display:flex;gap:16px;align-self:center}
.yk-map .side .ttl{font-family:${F_MIN};font-size:34px;letter-spacing:.3em;color:#fff}
.yk-map .leg{display:flex;flex-direction:column;gap:6px;font-size:12.5px;max-height:94vh;overflow:hidden;letter-spacing:.06em;min-width:190px}
.yk-map .leg div{display:flex;align-items:center;gap:10px}
.yk-map .leg i{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:11px;font-family:${F_JP};border:1px solid currentColor;flex:none}
.yk-map .leg .sw{width:20px;height:6px;border-radius:0;border:0}
.yk-map .leg .hint{margin-top:10px;font-size:11px;letter-spacing:.2em;opacity:.55;text-transform:uppercase}

/* title (v2: mode menu; fits 1280×720, 900×600 and a phone in landscape) */
.yk-title{position:absolute;inset:0;pointer-events:none;opacity:1;transition:opacity .6s,visibility 0s .6s}
.yk-title.gone{opacity:0;visibility:hidden}
.yk-title.gone *{pointer-events:none!important}
.yk-title .shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(3,4,9,.9) 0%,rgba(3,4,9,.74) 40%,rgba(3,4,9,.3) 70%,rgba(3,4,9,0) 90%),linear-gradient(0deg,rgba(3,4,9,.6),rgba(3,4,9,0) 30%)}
.yk-title .wrap{position:absolute;left:calc(clamp(18px,6vw,100px) + env(safe-area-inset-left,0px));top:50%;transform:translateY(-50%);display:flex;gap:clamp(14px,3vw,40px);align-items:flex-start;max-height:96vh}
.yk-title .logo{font-family:${F_MIN};font-weight:800;font-size:clamp(52px,15vh,150px);line-height:1;writing-mode:vertical-rl;letter-spacing:.06em;color:transparent;flex:none;
  -webkit-text-stroke:1.3px rgba(255,255,255,.95);text-shadow:0 0 22px rgba(98,240,255,.45),0 0 60px rgba(255,79,168,.25);animation:ykBuzz 7s infinite}
@keyframes ykBuzz{0%,100%{opacity:1}61%{opacity:1}62%{opacity:.55}63%{opacity:1}64.5%{opacity:.7}65.5%{opacity:1}}
.yk-title .col{display:flex;flex-direction:column;gap:clamp(5px,1.5vh,14px);padding-top:4px;width:clamp(240px,29vw,360px);flex:none}
.yk-title .col2{display:flex;flex-direction:column;gap:clamp(6px,1.8vh,16px);width:clamp(240px,31vw,400px);flex:none;max-height:92vh;overflow-y:auto;overflow-x:hidden;padding:clamp(10px,9vh,92px) 6px 26px 0;pointer-events:auto;-webkit-mask-image:linear-gradient(#000 calc(100% - 30px),transparent);mask-image:linear-gradient(#000 calc(100% - 30px),transparent);scrollbar-width:thin;scrollbar-color:rgba(98,240,255,.4) transparent}
.yk-title .en{font-size:clamp(24px,6vh,44px);font-weight:300;letter-spacing:.42em;line-height:1}
.yk-title .en .o{position:relative}.yk-title .en .o::before{content:"";position:absolute;left:.1em;width:.62em;top:-.1em;height:2px;background:currentColor;box-shadow:0 0 8px rgba(98,240,255,.7)}
.yk-title .sub{font-size:clamp(11px,1.9vh,14px);letter-spacing:.6em;text-transform:uppercase;color:var(--cy);margin-top:-2px}
.yk-title .rule{width:200px;height:1px;background:linear-gradient(90deg,var(--mg),transparent);box-shadow:0 0 8px var(--mg);margin:clamp(2px,.8vh,6px) 0 clamp(1px,.5vh,4px)}
.yk-title .blurb{font-size:clamp(11px,1.9vh,14px);line-height:1.6;opacity:.72;letter-spacing:.02em}
.yk-modes{display:flex;flex-direction:column;gap:clamp(3px,.8vh,7px)}
.yk-mode{pointer-events:auto;cursor:pointer;display:grid;grid-template-columns:clamp(30px,6.2vh,46px) 1fr;grid-template-rows:auto auto;align-items:center;column-gap:12px;text-align:left;
  background:rgba(6,8,14,.4);color:#fff;border:1px solid rgba(255,255,255,.16);border-left-width:2px;padding:clamp(2px,.8vh,8px) 12px clamp(2px,.8vh,8px) 6px;min-height:clamp(32px,7.6vh,56px);transition:border-color .18s,background .18s,box-shadow .18s;text-shadow:inherit}
.yk-mode .k{grid-row:1/3;font-family:${F_MIN};font-weight:600;font-size:clamp(16px,3.5vh,25px);text-align:center;color:rgba(255,255,255,.62);letter-spacing:0;transition:color .18s,text-shadow .18s}
.yk-mode .n{font-size:clamp(11.5px,2.1vh,15px);letter-spacing:.32em;text-transform:uppercase;line-height:1.2}
.yk-mode .d{font-size:clamp(11px,1.75vh,12.5px);opacity:.58;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
.yk-mode:hover,.yk-mode.sel{border-color:rgba(98,240,255,.55);background:linear-gradient(90deg,rgba(98,240,255,.13),rgba(6,8,14,.4));outline:none}
.yk-mode.sel{border-left-color:var(--cy);box-shadow:0 0 14px -4px var(--cy)}
.yk-mode.sel .k{color:var(--cy);text-shadow:0 0 10px rgba(98,240,255,.8)}
.yk-mode.sel .d{opacity:.85}
.yk-mode.story.sel{border-left-color:var(--mg);box-shadow:0 0 14px -4px var(--mg)}
.yk-mode.story.sel .k{color:#ff8cc6;text-shadow:0 0 10px rgba(255,79,168,.8)}
.yk-new{font-size:clamp(11px,1.65vh,12px);letter-spacing:.14em;color:var(--am);opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.yk-new b{font-weight:600;border:1px solid var(--am);padding:0 5px;margin-right:8px;border-radius:2px;letter-spacing:.1em}
.yk-btn{pointer-events:auto;cursor:pointer;background:rgba(6,8,14,.35);color:#fff;border:1px solid rgba(255,255,255,.75);padding:12px 26px;font-size:15px;letter-spacing:.4em;text-transform:uppercase;transition:all .2s;text-shadow:inherit}
.yk-btn:hover,.yk-btn:focus-visible{border-color:var(--cy);box-shadow:0 0 14px -2px var(--cy),inset 0 0 12px -6px var(--cy);color:#fff;outline:none}
.yk-seg{display:flex;gap:0;pointer-events:auto;flex-wrap:wrap}
.yk-seg button{cursor:pointer;background:transparent;color:rgba(255,255,255,.7);border:1px solid rgba(255,255,255,.3);padding:6px 14px;font-size:12px;letter-spacing:.24em;text-transform:uppercase;margin-left:-1px}
.yk-seg button:hover{color:#fff}
.yk-seg button.sel{color:#fff;border-color:var(--mg);box-shadow:0 0 10px -3px var(--mg);position:relative;z-index:1}
.yk-lbl{font-size:11px;letter-spacing:.34em;text-transform:uppercase;opacity:.55;margin-bottom:6px}
.yk-keys{display:grid;grid-template-columns:auto 1fr auto 1fr;gap:5px 12px;font-size:12px;letter-spacing:.04em;opacity:.8;align-items:center}
.yk-keys kbd{font-family:${F_LAT};font-size:11px;border:1px solid rgba(255,255,255,.4);border-radius:3px;padding:1px 6px;text-align:center;white-space:nowrap}
.yk-touchnote{font-size:12px;line-height:1.55;letter-spacing:.04em;opacity:.8;display:flex;gap:10px;align-items:flex-start}
.yk-touchnote svg{width:34px;height:22px;flex:none;opacity:.85;margin-top:1px}
.yk-title .foot{position:absolute;left:calc(clamp(18px,6vw,100px) + env(safe-area-inset-left,0px));bottom:clamp(8px,3vh,26px);font-size:11px;letter-spacing:.32em;text-transform:lowercase;opacity:.45}
.yk-title .deco{position:absolute;right:38px;bottom:30px;font-family:${F_MIN};font-size:14px;letter-spacing:.6em;opacity:.5;writing-mode:vertical-rl}
.yk-title .hint{font-size:11px;letter-spacing:.3em;opacity:.45;text-transform:uppercase}
@media (max-width:1180px){.yk-title .col2 .yk-keys{grid-template-columns:auto 1fr}}
@media (max-height:620px){.yk-title .blurb{display:none}.yk-title .hint{display:none}.yk-title .deco{display:none}}
@media (max-height:460px){.yk-title .foot{display:none}.yk-title .col2{padding-top:6px}.yk-keys{gap:3px 10px;font-size:11px}}

/* pause */
.yk-pause{position:absolute;inset:0;background:rgba(3,4,9,.66);backdrop-filter:blur(6px) saturate(.8);display:flex;align-items:center;justify-content:center;opacity:0;visibility:hidden;transition:opacity .25s,visibility 0s .25s}
.yk-pause.on{opacity:1;visibility:visible;transition:opacity .25s;pointer-events:auto}
.yk-pause .pn{display:flex;gap:30px;align-items:flex-start;max-height:92vh}
.yk-pause .vt{font-family:${F_MIN};font-size:46px;letter-spacing:.3em;writing-mode:vertical-rl;border-left:1px solid var(--cy);padding-left:14px;box-shadow:-6px 0 10px -10px var(--cy)}
.yk-pause .cols{display:flex;gap:44px}
.yk-pause .c1{display:flex;flex-direction:column;gap:18px;min-width:280px}
.yk-pause .h{font-size:13px;letter-spacing:.45em;text-transform:uppercase;opacity:.7}
.yk-range{pointer-events:auto;-webkit-appearance:none;appearance:none;width:240px;height:2px;background:rgba(255,255,255,.3);outline:none}
.yk-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#0b0d14;border:1px solid var(--cy);box-shadow:0 0 8px var(--cy);cursor:pointer}
.yk-range::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:#0b0d14;border:1px solid var(--cy)}
.yk-pause .resume{width:240px}

/* fps */
.yk-fps{position:absolute;left:50%;bottom:6px;transform:translateX(-50%);font:11px/1.3 ui-monospace,Menlo,monospace;color:#9fffb0;background:rgba(0,0,0,.5);padding:3px 8px;display:none;letter-spacing:.04em;white-space:nowrap}
.yk-fps.on{display:block}
@media (max-height:700px){#ui{--mm:172px}.yk-spd{font-size:64px}.yk-slab .s .k{font-size:64px}.yk-over .k{font-size:96px}}

/* ── v2 ── */
/* speed scale + nitro gauge */
.yk-sbar{position:relative;width:190px;height:3px;margin:7px 0 0 auto;background:repeating-linear-gradient(90deg,rgba(255,255,255,.28) 0 1px,rgba(255,255,255,.07) 1px calc(100%/11))}
.yk-sbar b{position:absolute;left:0;top:0;bottom:0;width:100%;background:linear-gradient(90deg,rgba(233,244,255,.55),#e9f4ff 70%,#ffc46b);transform-origin:left;transform:scaleX(0)}
.yk-sbar small{position:absolute;right:0;top:5px;font-size:11px;letter-spacing:.2em;opacity:.45}
.yk-nitro{width:190px;margin:16px 0 0 auto}
.yk-nitro.none{display:none}
.yk-nitro .lb{display:flex;justify-content:space-between;font-size:11px;letter-spacing:.3em;margin-bottom:4px}
.yk-nitro .lb span:first-child{color:var(--cy);opacity:.9}.yk-nitro .lb span:last-child{opacity:.65;font-variant-numeric:tabular-nums}
.yk-nitro .yk-bar{height:5px;background:rgba(98,240,255,.13);border-radius:1px}
.yk-nitro .yk-bar b{background:linear-gradient(90deg,#1f8fff,#62f0ff 65%,#e8fdff);box-shadow:0 0 8px rgba(98,240,255,.9);transition:transform .1s}
.yk-nitro.burn .yk-bar b{background:linear-gradient(90deg,#ff4fa8,#ff9ad0 60%,#fff);box-shadow:0 0 12px rgba(255,79,168,1);animation:ykBurn .18s infinite alternate}
.yk-nitro.burn .lb span:first-child{color:#ff8cc6;text-shadow:0 0 8px rgba(255,79,168,.9)}
.yk-nitro.ready .lb span:first-child{text-shadow:0 0 8px rgba(98,240,255,.9)}
@keyframes ykBurn{from{filter:brightness(1)}to{filter:brightness(1.7)}}
.yk-veh.boost .yk-spd{color:#ffe6f4;text-shadow:0 0 16px rgba(255,79,168,.85),0 1px 3px rgba(0,0,0,.6)}
/* GPS distance on the minimap */
.yk-mm{pointer-events:none}
.yk-mm canvas{pointer-events:auto;cursor:pointer}
.yk-gps{position:absolute;left:50%;top:calc(var(--mm) - 34px);transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:2px 10px 2px 8px;background:rgba(6,8,14,.82);border:1px solid var(--gc,#ffc46b);border-radius:11px;
  font-size:12px;letter-spacing:.1em;font-variant-numeric:tabular-nums;white-space:nowrap;opacity:0;transition:opacity .35s;color:#fff;box-shadow:0 0 10px -3px var(--gc,#ffc46b)}
.yk-gps.on{opacity:1}
.yk-gps i{font-style:normal;font-family:${F_JP};font-size:11px;color:var(--gc,#ffc46b)}
/* room banner uses the district slot */
.yk-dist .k.long{font-size:40px}
/* full map v2 */
.yk-map{gap:clamp(12px,2.4vw,28px);pointer-events:none}
.yk-map.on{pointer-events:auto}
.yk-map canvas{cursor:crosshair;touch-action:none;flex:none}
.yk-map .side{flex-direction:row;max-height:94vh}
.yk-map .side .ttl{font-size:clamp(22px,5vh,34px)}
.yk-map .leg{display:grid;grid-template-columns:repeat(2,minmax(130px,1fr));align-content:start;gap:5px 14px;font-size:12px;max-height:94vh;overflow-y:auto;min-width:0;width:clamp(170px,26vw,340px);pointer-events:auto;scrollbar-width:thin;scrollbar-color:rgba(98,240,255,.4) transparent}
.yk-map .leg .h2{grid-column:1/-1;font-size:11px;letter-spacing:.34em;opacity:.6;margin-top:6px}
.yk-map .leg i{width:19px;height:19px}
.yk-map .leg .hint{grid-column:1/-1;margin-top:8px;line-height:1.7}
.yk-map .close{grid-column:1/-1;justify-self:start;margin-top:6px;padding:9px 18px;font-size:12px;letter-spacing:.3em}
.yk-map .wpclr{grid-column:1/-1;justify-self:start;padding:7px 14px;font-size:11px;letter-spacing:.24em;border-color:#c99bff;display:none}
.yk-map .wpclr.on{display:block}
@media (max-width:1100px){.yk-map .leg{grid-template-columns:1fr}}
@media (max-height:560px){.yk-map .side .ttl{display:none}.yk-map .leg{font-size:11px;gap:3px 10px}}
/* pause v2 */
.yk-pause .pn{max-height:94vh;overflow-y:auto;padding:8px 10px;scrollbar-width:thin;scrollbar-color:rgba(98,240,255,.4) transparent}
.yk-pause .c1{gap:clamp(8px,2.2vh,18px)}
.yk-pause .row2{display:flex;flex-direction:column;gap:8px;width:240px;margin-top:-6px}
.yk-pause .row2 .yk-btn{padding:9px 0;font-size:12px;letter-spacing:.26em;white-space:nowrap;border-color:rgba(255,255,255,.45)}
@media (max-height:600px){.yk-pause .vt{display:none}.yk-pause .cols{gap:24px}.yk-pause .c2 .yk-keys{grid-template-columns:auto 1fr}}
/* modal rule: a venue / mini-game / photo mode owns the keyboard */
#ui.modal .yk-tip,#ui.modal .yk-prompt,#ui.modal .yk-hint{visibility:hidden!important;opacity:0!important}
body.photo #ui .yk-hud,body.photo #ui .yk-toasts,body.photo #ui .yk-map{display:none!important}
/* ── v2.1: stacking, modal rule, devices, shared panel kit, touch layout, small screens ── */
/* #ui sits above the touch overlay (#yk-touch, z 6): only #ui elements with pointer-events:auto catch a finger (minimap,
   tappable prompts, panels, the map); everything else lets the touch through to the stick and the buttons. */
#ui{z-index:7}
.yk-lan em{pointer-events:none}
.yk-prompt{bottom:calc(176px + env(safe-area-inset-bottom,0px))}
.yk-bust{bottom:calc(250px + env(safe-area-inset-bottom,0px))}
#ui .ya-prompt{bottom:calc(214px + env(safe-area-inset-bottom,0px))}
.yk-tip,.yk-sub,.yk-hint{margin-bottom:env(safe-area-inset-bottom,0px)}
.yk-tip.hold,.yk-hint.hold,.yk-dist.hold{opacity:0!important}
.yk-money.up b{color:#8dffb8}.yk-money.dn b{color:#ff8a80}
.yk-money b{transition:color .4s}
.yk-veh.fast .yk-sbar b{box-shadow:0 0 8px rgba(255,196,107,.8)}
.yk-veh.fast .yk-spd{color:#fff4e2}
.yk-nitro.low .lb span:last-child{color:#ff8a80;opacity:.9}
/* modal rule: a venue / mini-game / challenge list / photo mode owns the keyboard */
#ui.modal .ya-prompt{visibility:hidden!important;opacity:0!important}
#ui.modal .yk-mm,#ui.modal .yk-obj,#ui.modal .yk-veh,#ui.modal .yk-hp,#ui.modal .yk-dist,#ui.modal .yk-bust,#ui.modal .yk-gps{opacity:0!important;visibility:hidden;transition:opacity .2s,visibility 0s .2s}
/* devices: the HUD puts yk-dev-kb / yk-dev-pad / yk-dev-touch on <body> */
.yk-padonly,.yk-touchonly{display:none!important}
body.yk-dev-pad div.yk-padonly,body.yk-dev-touch div.yk-touchonly{display:block!important}
body.yk-dev-pad span.yk-padonly,body.yk-dev-touch span.yk-touchonly{display:inline!important}
body.yk-dev-pad .yk-kbonly,body.yk-dev-touch .yk-kbonly,body.yk-dev-pad #ui .kbonly{display:none!important}
body.yk-dev-pad #ui .yk-keys.yk-kbonly{display:none!important}
body.yk-dev-pad #ui .yk-prompt kbd,body.yk-dev-pad #ui .yk-tip kbd,body.yk-dev-pad #ui .yk-hint kbd,body.yk-dev-pad #ui .ya-prompt kbd,body.yk-dev-pad #ui .yk-relabel kbd{border-radius:13px;border-color:var(--cy);min-width:26px;padding:0 7px}
body.yk-dev-touch #ui .yk-prompt kbd,body.yk-dev-touch #ui .yk-tip kbd,body.yk-dev-touch #ui .yk-hint kbd,body.yk-dev-touch #ui .ya-prompt kbd,body.yk-dev-touch #ui .yk-relabel kbd{border-radius:13px;padding:0 9px;font-size:12px;letter-spacing:.06em;white-space:nowrap;background:rgba(98,240,255,.16);border-color:rgba(160,250,255,.85);width:auto}
/* tappable prompts (touch): the whole line is a button */
body.touch #ui .yk-prompt.tap.on,body.touch #ui .yk-hint.tap.on,body.touch #ui .ya-prompt.on,body.touch #ui [data-key],body.touch #ui .yk-tapkey{pointer-events:auto;cursor:pointer}
body.touch #ui .yk-prompt.tap,body.touch #ui .yk-hint.tap,body.touch #ui .ya-prompt{padding:9px 18px 9px 10px;border-radius:24px;background:rgba(6,8,14,.76);border:1px solid rgba(255,255,255,.3);box-shadow:0 0 14px -4px var(--cy)}
body.touch #ui .yk-prompt.tap.dn,body.touch #ui .yk-hint.tap.dn,body.touch #ui .ya-prompt.dn{background:rgba(98,240,255,.28)}
/* photo mode: time of day (N / RB / tap) */
.yk-ptime{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);display:none;align-items:center;gap:4px;padding:5px 8px;background:rgba(8,10,16,.72);border:1px solid rgba(255,255,255,.12);border-radius:10px;pointer-events:auto;text-shadow:none}
body.photo #ui .yk-ptime{display:flex}
.yk-ptime .l{font-size:11px;letter-spacing:.16em;opacity:.7;margin:0 6px 0 2px;white-space:nowrap}
.yk-ptime button{cursor:pointer;background:rgba(255,255,255,.06);color:#e9edf2;border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:5px 9px;font-size:12px;line-height:1.15;min-height:32px}
.yk-ptime button small{display:block;font-size:11px;opacity:.65}
.yk-ptime button.sel{border-color:#38e1ff;color:#bff4ff;background:rgba(56,225,255,.14)}
body.touch #ui .yk-ptime button{min-height:44px;padding:6px 11px}
body.yk-dev-pad #ui .yk-keys.yk-padonly,body.yk-dev-touch #ui .yk-keys2.yk-touchonly{display:grid!important}
.yk-keys2{grid-template-columns:auto 1fr auto 1fr;gap:5px 12px;font-size:12px;letter-spacing:.04em;opacity:.85;align-items:center}
.yk-keys2 kbd{font-family:${F_LAT};font-size:11px;border:1px solid rgba(160,250,255,.6);border-radius:10px;padding:1px 8px;text-align:center;white-space:nowrap}
@media (max-width:1180px){.yk-keys2{grid-template-columns:auto 1fr}}
/* gamepad cursor on the full map + device hint lines */
.yk-map .leg .hint span{display:block}

/* ── shared panel kit (documented at the top of this file) ── */
.yk-panel{position:absolute;z-index:30;left:50%;top:50%;transform:translate(-50%,-50%);width:min(640px,calc(100vw - 48px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)));
  max-height:calc(100vh - 40px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));display:none;flex-direction:column;background:rgba(6,8,14,.93);border-top:1px solid rgba(98,240,255,.65);
  box-shadow:0 20px 70px rgba(0,0,0,.7);pointer-events:auto;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);text-shadow:none;color:#eef1f8}
.yk-panel.on{display:flex}
.yk-panel.sm{width:min(440px,calc(100vw - 40px))}
.yk-panel.lg{width:min(900px,calc(100vw - 48px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)))}
.yk-ph{display:flex;align-items:baseline;gap:14px;padding:16px 24px 10px;flex:none}
.yk-ph .k{font-family:${F_BRUSH};font-weight:400;font-size:34px;line-height:1;color:var(--cy);text-shadow:0 0 14px rgba(98,240,255,.5)}
.yk-ph .t{font-size:13px;letter-spacing:.38em;text-transform:uppercase;opacity:.85}
.yk-ph .c{margin-left:auto;font-size:15px;letter-spacing:.08em;color:var(--am);font-variant-numeric:tabular-nums}
.yk-pb,.yk-scroll{overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y;scrollbar-width:thin;scrollbar-color:rgba(98,240,255,.4) transparent}
.yk-pb{padding:0 24px 8px;flex:1 1 auto;min-height:0}
.yk-pf{display:flex;align-items:center;gap:12px;padding:12px 24px 16px;font-size:12px;letter-spacing:.1em;flex:none;flex-wrap:wrap}
.yk-pf .yk-pbtn:first-of-type{margin-left:auto}
.yk-panel kbd{font-family:${F_LAT};font-size:11px;min-width:22px;height:22px;padding:0 5px;display:inline-grid;place-items:center;border:1px solid var(--cy);border-radius:3px;margin-right:4px}
.yk-item{display:grid;grid-template-columns:1fr auto;gap:2px 14px;width:100%;text-align:left;background:transparent;color:inherit;border:0;border-bottom:1px solid rgba(255,255,255,.08);border-left:2px solid transparent;
  padding:10px 12px;cursor:pointer;font:inherit;pointer-events:auto;min-height:44px;transition:background .15s,border-color .15s;text-shadow:none}
.yk-item .nm{font-size:15px;font-weight:400}.yk-item .nm small{font-size:12px;opacity:.6;margin-left:8px}
.yk-item .ds{grid-column:1;font-size:12px;opacity:.68;line-height:1.35}
.yk-item .yk-price{grid-row:1/3;grid-column:2;align-self:center}
.yk-item:hover,.yk-item.sel,.yk-item:focus-visible{background:linear-gradient(90deg,rgba(98,240,255,.14),transparent);border-left-color:var(--cy);outline:none}
.yk-item.owned .yk-price{color:rgba(255,255,255,.45)}
.yk-item.locked,.yk-item[disabled]{opacity:.45;cursor:default}
.yk-price{font-size:15px;color:#8dffb8;font-variant-numeric:tabular-nums;letter-spacing:.04em;white-space:nowrap}
.yk-price.no{color:#ff8a80}
.yk-pbtn{pointer-events:auto;cursor:pointer;background:rgba(6,8,14,.35);color:#fff;border:1px solid rgba(255,255,255,.5);padding:9px 18px;font:inherit;font-size:12px;letter-spacing:.24em;text-transform:uppercase;min-height:36px;transition:border-color .15s,box-shadow .15s;text-shadow:none}
.yk-pbtn:hover,.yk-pbtn:focus-visible{border-color:var(--cy);box-shadow:0 0 12px -3px var(--cy);outline:none}
.yk-pbtn.pri{border-color:var(--mg);box-shadow:0 0 12px -4px var(--mg)}
body.touch #ui .yk-pbtn{min-height:44px;padding:12px 22px}
body.touch #ui .yk-item{min-height:52px}
body.touch #ui .yk-panel:not(.sm){width:calc(100vw - 20px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))}
body.touch #ui .yk-panel{max-height:calc(100vh - 14px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))}
@media (max-height:500px){.yk-ph{padding:10px 18px 6px}.yk-ph .k{font-size:26px}.yk-pb{padding:0 18px 6px}.yk-pf{padding:8px 18px 10px}}
/* activities' challenge list on small / touch screens */
#ui .ya-panel .bd{overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y}
body.touch #ui .ya-panel{width:calc(100vw - 20px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));max-height:calc(100vh - 14px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))}
body.touch #ui .ya-panel .ft>span:first-child,body.yk-dev-pad #ui .ya-panel .ft>span:first-child{display:none}
body.yk-dev-pad #ui .ya-panel .ft::before{content:"Ⓑ close · right stick scrolls";letter-spacing:.12em}
body.touch #ui .ya-panel .ft button{padding:12px 24px;font-size:13px}
@media (max-width:760px){#ui .ya-panel .ls{grid-template-columns:1fr}#ui .ya-panel .rec{grid-template-columns:repeat(2,1fr)!important}}
@media (max-height:500px){#ui .ya-panel .hd{padding:10px 18px 6px}#ui .ya-panel .hd .k{font-size:28px}#ui .ya-panel .bd{padding:0 18px 6px}#ui .ya-panel .ft{padding:8px 18px 10px}}

/* ── touch layout (body.touch, set by input.js). Thumbs: the left 40 % below 40 % height (floating stick) and the
   bottom-right button cluster (≤ 262 × 190 px, a little bigger on tablets). Prompts, hints and tips share one slot
   between the thumbs; the vehicle panel sits at the bottom centre; the top row of buttons sits under the money. ── */
body.touch #ui{--mm:132px}
@media (min-height:600px){body.touch #ui{--mm:172px}}
body.touch #ui .yk-mm{left:calc(10px + env(safe-area-inset-left,0px));top:calc(8px + env(safe-area-inset-top,0px));bottom:auto}
body.touch #ui .yk-road{display:none}
body.touch #ui .yk-gps{top:calc(var(--mm) - 26px);font-size:11px;padding:1px 8px 1px 6px}
body.touch #ui .yk-hp{left:calc(10px + env(safe-area-inset-left,0px));top:calc(var(--mm) + 14px + env(safe-area-inset-top,0px));bottom:auto}
body.touch #ui .yk-obj{left:calc(var(--mm) + 24px + env(safe-area-inset-left,0px));top:calc(8px + env(safe-area-inset-top,0px));max-width:min(360px,calc(100vw - var(--mm) - 270px));min-width:150px;padding:4px 20px 6px 0;gap:9px}
body.touch #ui .yk-obj .tt{font-size:11px}
body.touch #ui .yk-obj .tx{font-size:14px;margin-top:2px}
body.touch #ui .yk-obj .meta{font-size:13px;margin-top:3px}
body.touch #ui .yk-tr{top:calc(6px + env(safe-area-inset-top,0px));right:calc(12px + env(safe-area-inset-right,0px));gap:0}
body.touch #ui .yk-clock{font-size:12px;gap:6px}
body.touch #ui .yk-clock svg{width:14px;height:14px}
body.touch #ui .yk-money{font-size:24px}
body.touch #ui .yk-heat{zoom:.72;margin-top:5px}
body.touch #ui .yk-pop{font-size:16px}
body.touch #ui .yk-cats{font-size:12px;margin-top:2px}
body.touch #ui .yk-dist{right:auto;left:calc(10px + env(safe-area-inset-left,0px));top:calc(var(--mm) + 44px + env(safe-area-inset-top,0px));transform:none;flex-direction:column;align-items:flex-start;gap:3px}
body.touch #ui .yk-dist .k,body.touch #ui .yk-dist .k.long{writing-mode:horizontal-tb;font-size:24px}
body.touch #ui .yk-dist .r{writing-mode:horizontal-tb;border:0;padding:0;margin:0;letter-spacing:.3em;font-size:11px}
body.touch #ui .yk-toasts{width:min(360px,44vw)}
body.touch #ui .yk-toast{font-size:14px;padding:7px 16px 8px}
body.touch #ui .yk-prompt,body.touch #ui .yk-hint,body.touch #ui .yk-tip{top:auto;bottom:calc(16px + env(safe-area-inset-bottom,0px));margin:0;max-width:min(440px,calc(100vw - 530px));min-width:min(240px,calc(100vw - 530px));white-space:normal;justify-content:center;text-align:center;font-size:14px}
body.touch #ui .yk-hint{border-left:0}
body.touch #ui.incar .yk-prompt,body.touch #ui.incar .yk-hint,body.touch #ui.incar .yk-tip{bottom:calc(126px + env(safe-area-inset-bottom,0px))}
body.touch #ui .ya-prompt{bottom:calc(72px + env(safe-area-inset-bottom,0px));max-width:min(440px,calc(100vw - 530px));white-space:normal;justify-content:center;text-align:center;font-size:14px}
body.touch #ui.incar .ya-prompt{bottom:calc(182px + env(safe-area-inset-bottom,0px))}
body.touch #ui .yk-sub{top:auto;bottom:calc(70px + env(safe-area-inset-bottom,0px));margin:0;max-width:min(560px,calc(100vw - 488px));font-size:15px;padding:5px 30px}
body.touch #ui.incar .yk-sub{bottom:calc(178px + env(safe-area-inset-bottom,0px));max-width:min(560px,calc(100vw - 340px))}
body.touch #ui .yk-bust{bottom:calc(236px + env(safe-area-inset-bottom,0px))}
body.touch #ui .yk-veh{right:auto;left:50%;bottom:calc(6px + env(safe-area-inset-bottom,0px));transform:translate(-50%,8px);text-align:center}
body.touch #ui .yk-veh.on{transform:translate(-50%,0)}
body.touch #ui .yk-veh .row{justify-content:center;gap:8px}
body.touch #ui .yk-spd{font-size:46px}
body.touch #ui .yk-gear{width:26px;height:32px;font-size:16px;margin-bottom:4px}
body.touch #ui .yk-unit{margin-bottom:4px}
body.touch #ui .yk-sbar,body.touch #ui .yk-nitro,body.touch #ui .yk-veh .dmg{width:150px;margin-left:auto;margin-right:auto}
body.touch #ui .yk-nitro{margin-top:8px}
body.touch #ui .yk-veh .dmg{margin-top:6px}
body.touch #ui .yk-veh .name,body.touch #ui .yk-veh .radio{position:absolute;right:100%;margin-right:14px;white-space:nowrap;text-align:right;height:auto}
body.touch #ui .yk-veh .name{bottom:58px}body.touch #ui .yk-veh .radio{bottom:36px}
body.touch #ui .yk-style{right:auto;left:50%;transform:translateX(-50%);text-align:center}
body.touch #ui .yk-style .d,body.touch #ui .yk-style .n{right:auto;left:50%;translate:-50% 0}
body.touch #ui .yk-mstart .k{font-size:30px}body.touch #ui .yk-mstart .t{font-size:18px}body.touch #ui .yk-mstart .x{max-width:360px;font-size:13px}
body.touch #ui .yk-btn{padding:15px 24px}
body.touch #ui .yk-seg button{padding:11px 15px}
body.touch #ui .yk-mode{min-height:44px}
body.touch #ui .yk-keys,body.touch #ui .kbonly{display:none}
body.touch #ui .yk-map .close{padding:14px 26px}
body.touch #ui .yk-map .wpclr{padding:12px 18px}
/* activities' run timer / drift / speed-camera readouts on touch (their CSS is theirs; this only moves them clear) */
body.touch #ui .ya-run{left:calc(var(--mm) + 24px + env(safe-area-inset-left,0px));right:auto;top:calc(8px + env(safe-area-inset-top,0px));flex-direction:row;text-align:left;min-width:0;padding:4px 22px 6px 0;background:linear-gradient(90deg,rgba(5,6,10,.62),rgba(5,6,10,.36) 70%,transparent)}
body.touch #ui .ya-run .tag{border-left:0;border-right:1px solid currentColor;padding:0 6px 0 0}
body.touch #ui .ya-run .big{font-size:30px}
body.touch #ui .ya-run .meta{justify-content:flex-start}
body.touch #ui .ya-run .warn{min-height:0}
body.touch #ui .ya-drift{top:30%}body.touch #ui .ya-drift .sc{font-size:42px}
body.touch #ui .ya-trap{top:26%}body.touch #ui .ya-trap .v{font-size:64px}
body.touch #ui .ya-cd{font-size:96px}body.touch #ui .ya-cd.go{font-size:80px}
body.touch #ui .ya-res .s .k{font-size:56px}body.touch #ui .ya-res .info{min-width:220px;padding:14px 18px}
@media (pointer:coarse){#ui .yk-mode{min-height:44px}#ui .yk-seg button{padding:10px 14px}}
/* venues.js prompt shares the HUD's one prompt slot (the HUD never shows its own prompt while that one is up) */
#ui .vn-root .vn-prompt{bottom:calc(176px + env(safe-area-inset-bottom,0px))}
body.touch #ui .vn-root .vn-prompt{bottom:calc(16px + env(safe-area-inset-bottom,0px));max-width:min(440px,calc(100vw - 530px));white-space:normal;flex-wrap:wrap;justify-content:center;text-align:center;font-size:14px;
  padding:9px 18px 9px 10px;border-radius:24px;background:rgba(6,8,14,.76);border:1px solid rgba(255,255,255,.3);box-shadow:0 0 14px -4px var(--cy)}
body.touch #ui.incar .vn-root .vn-prompt{bottom:calc(126px + env(safe-area-inset-bottom,0px))}
body.yk-dev-touch #ui .vn-prompt kbd{border-radius:13px;padding:0 9px;font-size:12px;letter-spacing:.06em;white-space:nowrap;background:rgba(98,240,255,.16);border-color:rgba(160,250,255,.85);width:auto}
body.yk-dev-pad #ui .vn-prompt kbd{border-radius:13px;min-width:26px;padding:0 7px}
body.touch #ui .vn-buffs{top:calc(var(--yk-trb,96px) + 54px);right:calc(12px + env(safe-area-inset-right,0px))}
/* result card: a dark backing so the text reads over bright shop fronts */
.yk-slab .info{background:linear-gradient(90deg,rgba(6,8,14,.74),rgba(6,8,14,.42) 75%,transparent)}
.yk-obj .tx,.yk-tip,.yk-prompt{text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.6)}
#yk-photo .hint{font-size:11px}
@media (max-height:700px){.yk-slab{top:40%}}
/* phones: a compact result card (horizontal kanji, no detail line) high enough to clear the vehicle panel */
@media (max-height:500px){.yk-slab{top:34%}.yk-slab .s{padding:10px 14px}.yk-slab .s .k{writing-mode:horizontal-tb;font-size:38px}.yk-slab .seal{display:none}
  .yk-slab .info{padding:10px 16px}.yk-slab .info .x{display:none}.yk-slab .info .rw{font-size:22px;margin-top:4px}.yk-mstart{top:26%}}
@media (min-height:560px){.yk-mode .d,.yk-new{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}}
.yk-tr,.yk-veh,.yk-dist,.yk-road{text-shadow:0 1px 3px rgba(0,0,0,.9),0 0 12px rgba(0,0,0,.55)}
/* venues.js panel footer: 11 px keys; on touch the panel is tapped directly, so the key hints go */
#ui .vn-foot kbd{font-size:11px}
body.yk-dev-touch #ui .vn-foot span{display:none}
body.touch #ui .yk-sbar small{display:none}
/* photo.js panel: thumb-sized on touch, no text under 11 px */
#yk-photo button small{font-size:11px}
body.touch #yk-photo button{min-height:44px;padding:7px 11px}
body.touch #yk-photo button.snap{padding:10px 20px}

/* ── round 3: weapon slot, health that reads in a fight, hit feedback, tower height ── */
.yk-hp .lb .mk{display:none;margin-left:10px;letter-spacing:.12em;color:#8dffb8;opacity:1}
.yk-hp .lb .mk.on{display:inline}
.yk-hp .lb .mk svg{width:10px;height:10px;vertical-align:-1px;margin-right:3px}
.yk-hp .yk-bar{height:4px}
.yk-hp.fight .yk-bar{height:6px;background:rgba(255,255,255,.18);box-shadow:0 0 0 1px rgba(0,0,0,.35)}
.yk-hp.fight .lb{opacity:.95}
.yk-hp.hit .yk-bar b{animation:ykHpHit .45s ease-out}
@keyframes ykHpHit{0%{filter:brightness(2.6)}100%{filter:none}}
.yk-hp .yk-bar i{position:absolute;left:0;top:0;bottom:0;width:100%;background:rgba(255,150,120,.55);transform-origin:left;transition:transform .6s .25s}
.yk-wpn{position:absolute;left:calc(26px + env(safe-area-inset-left,0px));bottom:calc(var(--mm) + 92px + env(safe-area-inset-bottom,0px));
  display:flex;flex-direction:column;align-items:flex-start;gap:6px;opacity:0;transform:translateX(-8px);transition:opacity .35s,transform .35s;pointer-events:none}
.yk-wpn.on{opacity:1;transform:none}
.yk-wpn.idle{opacity:.55}
.yk-wpn .cur{display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;background:linear-gradient(90deg,rgba(5,6,10,.62),rgba(5,6,10,.38) 75%,transparent)}
.yk-wpn .ic{width:40px;height:40px;flex:none;display:flex;align-items:center;justify-content:center;border:1px solid rgba(255,255,255,.28);border-radius:50%;color:#eef1f8;background:rgba(6,8,14,.5)}
.yk-wpn.armed .ic{border-color:rgba(255,196,107,.85);color:#ffe2b0;box-shadow:0 0 10px -2px rgba(255,170,80,.7)}
.yk-wpn .ic svg{width:26px;height:26px}
.yk-wpn .nm{display:flex;flex-direction:column;line-height:1.1}
.yk-wpn .nm b{font-family:${F_JP};font-weight:700;font-size:15px;letter-spacing:.08em}
.yk-wpn .nm span{font-size:11px;letter-spacing:.28em;text-transform:uppercase;opacity:.7}
.yk-wpn .am{font-size:18px;font-weight:400;font-variant-numeric:tabular-nums;color:var(--am);margin-left:4px;letter-spacing:.04em}
.yk-wpn .am.out{color:#ff8a80}
.yk-wpn .am:empty{display:none}
.yk-wpn .strip{display:flex;gap:6px;opacity:0;transform:translateY(4px);transition:opacity .2s,transform .2s;padding-left:2px}
.yk-wpn .strip.on{opacity:1;transform:none}
.yk-wpn .strip i{width:30px;height:30px;display:flex;align-items:center;justify-content:center;border:1px solid rgba(255,255,255,.22);border-radius:50%;background:rgba(6,8,14,.55);color:rgba(238,241,248,.6)}
.yk-wpn .strip i.sel{border-color:var(--am);color:#fff;box-shadow:0 0 8px -1px rgba(255,190,100,.8);transform:scale(1.1)}
.yk-wpn .strip i svg{width:19px;height:19px}
.yk-hurt{position:absolute;inset:0;pointer-events:none;opacity:0;box-shadow:inset 0 0 46px 2px rgba(255,40,30,.26);transition:opacity .4s}
.yk-hurt.on{opacity:1;transition:opacity .05s}
.yk-hurt.low{opacity:.35;animation:ykLowHp 1.4s ease-in-out infinite}
@keyframes ykLowHp{0%,100%{opacity:.18}50%{opacity:.45}}
.yk-tags{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.yk-tag{position:absolute;left:0;top:0;display:none;flex-direction:column;align-items:center;gap:3px;will-change:transform}
.yk-tag.on{display:flex}
.yk-tag .hb{width:54px;height:4px;background:rgba(6,8,14,.7);box-shadow:0 0 0 1px rgba(255,255,255,.28);position:relative;overflow:hidden}
.yk-tag .hb b{position:absolute;left:0;top:0;bottom:0;width:100%;background:#f2f6ff;transform-origin:left;transition:transform .2s}
.yk-tag .hb b.lo{background:#ff7a5a}
.yk-tag .hb.no{display:none}
.yk-tag .w{font-family:${F_JP};font-size:11px;letter-spacing:.12em;opacity:.9;white-space:nowrap;color:#ffe2b0;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 8px rgba(0,0,0,.8)}
.yk-tag .w small{font-family:${F_LAT};font-size:10px;letter-spacing:.2em;margin-left:5px;opacity:.8}
.yk-tag .w.dead{color:#c9d2ea}
.yk-tag .w:empty{display:none}
.yk-hm{position:absolute;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;display:none;pointer-events:none;scale:.8}
.yk-hm.on{display:block;animation:ykHm .22s ease-out forwards}
.yk-hm i{position:absolute;left:12px;top:0;width:2px;height:6px;background:#fff;box-shadow:0 0 4px rgba(255,190,110,.7);transform-origin:1px 13px}
.yk-hm i:nth-child(1){transform:rotate(45deg)}.yk-hm i:nth-child(2){transform:rotate(135deg)}.yk-hm i:nth-child(3){transform:rotate(225deg)}.yk-hm i:nth-child(4){transform:rotate(315deg)}
.yk-hm.big i{background:#ffd9a0;height:7px}
@keyframes ykHm{0%{opacity:.95;scale:.6}40%{opacity:.95;scale:.9}100%{opacity:0;scale:1}}
/* round 3.1: run toggle mark (left column, on the weapon slot's row; above it while the slot shows) */
.yk-runmk{position:absolute;left:calc(26px + env(safe-area-inset-left,0px));bottom:calc(var(--mm) + 92px + env(safe-area-inset-bottom,0px));display:flex;align-items:baseline;gap:6px;
  padding:2px 10px 3px 8px;border:1px solid rgba(98,240,255,.45);border-radius:10px;background:rgba(6,8,14,.45);color:#dff9ff;font-size:10px;letter-spacing:.26em;
  opacity:0;transform:translateX(-6px);transition:opacity .25s,transform .25s,bottom .25s;pointer-events:none}
.yk-runmk b{font-family:${F_JP};font-size:13px;font-weight:700;letter-spacing:0;color:#62f0ff}
.yk-runmk.on{opacity:.82;transform:none}
#ui.wpnon .yk-runmk{bottom:calc(var(--mm) + 146px + env(safe-area-inset-bottom,0px))}
#ui.wpnon .yk-runmk.strip{opacity:0}
#ui.modal .yk-runmk,#ui.incar .yk-runmk,body.touch #ui .yk-runmk,body.photo #ui .yk-runmk{display:none}
.yk-alt{display:none;margin-top:4px;font-size:12px;letter-spacing:.22em;color:rgba(238,241,248,.72);font-variant-numeric:tabular-nums}
.yk-alt.on{display:block}
.yk-alt .jp{margin-right:8px;letter-spacing:.1em;color:#ffb27a}
#ui.modal .yk-wpn,#ui.incar .yk-wpn,#ui.modal .yk-tags{display:none}
body.photo #ui .yk-tags,body.photo #ui .yk-hurt{display:none}
body.touch #ui .yk-wpn{left:calc(10px + env(safe-area-inset-left,0px));top:calc(var(--mm) + 40px + env(safe-area-inset-top,0px));bottom:auto;flex-direction:row;align-items:center}
body.touch #ui .yk-wpn .strip{order:2;transform:translateX(-4px)}
body.touch #ui .yk-wpn .strip.on{transform:none}
body.touch #ui .yk-wpn .cur{padding:2px 12px 2px 2px}
body.touch #ui .yk-wpn .ic{width:30px;height:30px}
body.touch #ui .yk-wpn .ic svg{width:20px;height:20px}
body.touch #ui .yk-wpn .nm{flex-direction:row;align-items:baseline;gap:8px}
body.touch #ui .yk-wpn .nm b{font-size:13px}
body.touch #ui .yk-wpn .am{font-size:15px}
body.touch #ui .yk-wpn .strip i{width:26px;height:26px}
body.touch #ui .yk-wpn .strip i svg{width:16px;height:16px}
body.touch #ui.wpnon .yk-dist{top:calc(var(--mm) + 80px + env(safe-area-inset-top,0px))}
body.touch #ui .yk-alt{font-size:11px;margin-top:2px}
/* review: the health label must stay on one line (on a phone it wrapped and its bar ran through the weapon slot) */
.yk-hp .lb{white-space:nowrap}
body.touch #ui .yk-hp .lb{letter-spacing:.14em}
.yk-hp .lb .v{margin-left:8px}
.yk-hp.mk .lb{letter-spacing:.16em}
body.touch #ui .yk-hp.mk .lb .en{display:none}

/* ── short screens (phones in landscape, small laptops) ── */
@media (max-height:500px){
  .yk-slab .s .k{font-size:52px}.yk-slab .s{padding:16px 12px}.yk-slab .info{padding:16px 18px;max-width:280px}.yk-slab .info .t{font-size:18px}.yk-slab .info .rw{font-size:26px}
  .yk-over .k{font-size:76px}.yk-over .e b{font-size:16px;letter-spacing:.4em}
  .yk-end .k{font-size:70px}.yk-end .t{font-size:24px}.yk-end .l{font-size:13px;margin-top:12px}.yk-end .f{margin-top:12px}
  .yk-title .rule,.yk-title .yk-new{display:none}
  .yk-title .logo{font-size:clamp(46px,20vh,90px)}
  .yk-pause .c1{display:grid;grid-auto-flow:column;grid-template-rows:repeat(4,auto);column-gap:28px;row-gap:10px;align-items:start;min-width:0}
  .yk-pause .row2{margin-top:0}
  .yk-pause .cols{gap:22px}
  .yk-pause .c2{max-width:260px}
}
@media (max-height:420px){.yk-title .col{gap:4px}.yk-title .en{font-size:22px}.yk-modes{gap:4px}}
`;

const CONTROLS = [
  ['W / S', 'gas · brake · walk'], ['A / D', 'steer · turn'],
  ['Mouse', 'look around'], ['Shift', 'run on / off · boost (car)'],
  ['Space', 'handbrake · jump (hold: higher)'], ['F', 'enter · exit car'],
  ['E / Enter', 'use · talk'], ['J / click', 'attack'],
  ['Q', 'next weapon'], ['H', 'horn'],
  ['R', 'radio'], ['C', 'camera'],
  ['B', 'look back'], ['L', 'lights'],
  ['T', 'side job'], ['V', 'photo mode'],
  ['K', 'challenges'], ['M', 'map · GPS'],
  ['Esc / P', 'pause'],
];
const CONTROLS_PAD = [
  ['L stick', 'walk · steer'], ['R stick', 'look around'],
  ['RT / LT', 'gas · brake'], ['RB', 'nitro'],
  ['Ⓐ', 'handbrake · jump (hold) · use'], ['Ⓑ', 'run on / off · back'],
  ['Ⓧ', 'attack'], ['LT', 'next weapon (on foot)'], ['Ⓨ', 'enter · exit car'],
  ['L3', 'horn'], ['R3', 'photo mode'],
  ['▲ / ▼', 'radio · lights'], ['◀ / ▶', 'camera · side job'],
  ['Back', 'map · GPS'], ['Start', 'pause · challenges'],
];
const CONTROLS_TOUCH = [
  ['left thumb', 'walk · steer'], ['drag right', 'look around'],
  ['GAS / BRAKE', 'drive · reverse'], ['BOOST ニトロ', 'nitro'],
  ['ENTER 乗', 'get in · out'], ['USE 使', 'shops · talk'],
  ['ATTACK 撃', 'punch · swing · throw'], ['WEAPON 武', 'next weapon'],
  ['JUMP 跳', 'hold to jump higher'], ['RUN 走', 'tap: run on / off'], ['glowing line', 'tap it to do it'], ['❚❚', 'pause · challenges'],
  ['地 · ◉', 'map · camera'], ['♪ · 写', 'radio · photo'],
];
const keysHTML = () => '<div class="yk-keys yk-kbonly">' + CONTROLS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('') + '</div>'
  + '<div class="yk-keys yk-padonly">' + CONTROLS_PAD.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('') + '</div>'
  + '<div class="yk-keys2 yk-touchonly">' + CONTROLS_TOUCH.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('') + '</div>';
const PAD_SVG = '<svg viewBox="0 0 34 22" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M9 4h16c4 0 6 3 7 8s0 8-3 8c-2 0-3-2-5-4H10c-2 2-3 4-5 4-3 0-4-3-3-8S5 4 9 4z"/><path d="M8 9v5M5.5 11.5h5"/><circle cx="24" cy="10" r="1"/><circle cx="27" cy="13" r="1"/></svg>';
const inputNoteHTML = () => `<div class="yk-touchnote yk-kbonly">${PAD_SVG}<span>A gamepad and touch both work too — plug in a pad, or just tap the screen.</span></div>`
  + `<div class="yk-touchnote yk-padonly">${PAD_SVG}<span>Controller ready — stick or d-pad to choose, Ⓐ to pick, Ⓑ to go back.</span></div>`;
// photo-mode time of day presets
const PTIMES = [['Dusk', '夕', 18.6], ['Night', '夜', 21.5], ['Late', '深夜', 1.5], ['Dawn', '暁', 5.2], ['Day', '昼', 13]];
let ptSel = -1;
function setPhotoTime(i) {
  i = (i + PTIMES.length) % PTIMES.length; ptSel = i;
  call(env, 'setTime', PTIMES[i][2]);
  if (E.ptBtns) E.ptBtns.forEach((b, k) => on(b, k === i, 'sel'));
  G.emit('ui', { type: 'select' });
}
// title-screen modes → G.emit('quickstart', {mode})
const MODES = [
  ['story', '物語', 'Story', 'Tatsu’s last night: four jobs across the ward'],
  ['free', '自由', 'Free Roam', 'No story. Shops, cars and the city, your pace'],
  ['trial', '計時', 'Time Attack', 'Beat the clock, then beat your own ghost'],
  ['drift', '滑走', 'Drift', 'Slide through drift zones, keep it sideways'],
  ['pursuit', '逃走', 'Hot Pursuit', 'Police on you from the first second. Lose them'],
];

// weather glyphs (thin line icons)
const GLYPH = {
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.6A7 7 0 0 1 15.5 3.5z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M7 18h10.5a4 4 0 0 0 .4-8A6 6 0 0 0 6.4 9.2 4.4 4.4 0 0 0 7 18z"/></svg>',
  rain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M7 14h10.5a3.6 3.6 0 0 0 .4-7.2A5.6 5.6 0 0 0 6.6 6.3 4 4 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/></svg>',
  storm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M7 13h10.5a3.6 3.6 0 0 0 .4-7.2A5.6 5.6 0 0 0 6.6 5.3 4 4 0 0 0 7 13z"/><path d="M7 16l-1.5 4M11 16l-1.5 4M15 16l-1.5 4M19 16l-1.5 4"/></svg>',
};

// minimap / map colours per blip kind and POI glyphs
// rooms (layout.ROOMS kinds) and blip-source types (ARCH2) → glyph + colour + legend name
const ROOM_ICON = {
  konbini: { g: '店', c: '#7dffcf', n: 'Konbini · 24 h' }, arcade: { g: '遊', c: '#ff7ae0', n: 'Game centre' },
  ramen: { g: '麺', c: '#ffc46b', n: 'Ramen counter' }, clothing: { g: '服', c: '#c99bff', n: 'Boutique' },
  bar: { g: '酒', c: '#ff9c6b', n: 'Bar' }, apartment: { g: '家', c: '#9fd4ff', n: 'Your flat (save)' },
  dealer: { g: '車', c: '#62f0ff', n: 'Car dealer · tuning' }, lobby: { g: '展', c: '#ffe08a', n: 'Sky deck tower' },
  skydeck: { g: '展', c: '#ffe08a', n: 'Sky deck' },
  // round 3: ten street rooms + the three Tokyo Tower rooms (the tower itself is drawn as its own icon)
  dojo: { g: '武', c: '#ff6b5e', n: 'Dojo · weapons' }, gym: { g: '拳', c: '#ff9c6b', n: 'Boxing gym' },
  sento: { g: '湯', c: '#7fd8ff', n: 'Sentō · bath' }, hotel: { g: '宿', c: '#b9a6ff', n: 'Capsule hotel' },
  pharmacy: { g: '薬', c: '#8dffb8', n: 'Drugstore' }, sushi: { g: '鮨', c: '#ffb38a', n: 'Conveyor sushi' },
  karaoke: { g: '歌', c: '#ff7ae0', n: 'Karaoke' }, books: { g: '本', c: '#e8d6a8', n: 'Books · manga' },
  catcafe: { g: '猫', c: '#ffd27a', n: 'Cat café' }, electronics: { g: '電', c: '#62f0ff', n: 'Electronics' },
  towerlobby: { g: '塔', c: '#ff8a4c', n: 'Tokyo Tower', jp: '東京タワー', tower: true },
  towerdeck: { g: '塔', c: '#ff8a4c', n: 'Main Deck · 150 m', jp: 'メインデッキ', tower: true },
  towertop: { g: '塔', c: '#ff8a4c', n: 'Top Deck · 250 m', jp: 'トップデッキ', tower: true },
};
const ROOM_DEF = { g: '入', c: '#cfd6e6', n: 'Walk in' };   // any room kind this file does not know yet
const roomIcon = k => ROOM_ICON[k] || ROOM_DEF;
const TYPE_ICON = {
  shop: ROOM_ICON.konbini, food: ROOM_ICON.ramen, arcade: ROOM_ICON.arcade, clothes: ROOM_ICON.clothing, home: ROOM_ICON.apartment,
  dealer: ROOM_ICON.dealer, bar: ROOM_ICON.bar, tower: ROOM_ICON.towerlobby,
  trial: { g: '競', c: '#62f0ff', n: 'Time trial' }, drift: { g: '滑', c: '#ff4fa8', n: 'Drift zone' },
  trap: { g: '速', c: '#ffd84a', n: 'Speed trap' }, pursuit: { g: '逃', c: '#ff5a48', n: 'Hot pursuit' },
  job: { g: '職', c: '#ff9a3c', n: 'Job' },
  // round 3
  weapon: ROOM_ICON.dojo, dojo: ROOM_ICON.dojo, gym: ROOM_ICON.gym, bath: ROOM_ICON.sento, sento: ROOM_ICON.sento,
  hotel: ROOM_ICON.hotel, pharmacy: ROOM_ICON.pharmacy, sushi: ROOM_ICON.sushi, karaoke: ROOM_ICON.karaoke,
  books: ROOM_ICON.books, cat: ROOM_ICON.catcafe, catcafe: ROOM_ICON.catcafe, gadgets: ROOM_ICON.electronics,
  electronics: ROOM_ICON.electronics, souvenir: ROOM_ICON.towerlobby,
};
// weapons (ids fixed by ARCH3; combat.js owns the real table — these names are the fallback) + my own line icons
const WPN_IDS = ['fists', 'bat', 'bokken', 'katana', 'shuriken'];
const WPN_FALL = {
  fists: { name: 'Fists', jp: '素手' }, bat: { name: 'Bat', jp: 'バット' }, bokken: { name: 'Bokken', jp: '木刀' },
  katana: { name: 'Katana', jp: '刀' }, shuriken: { name: 'Shuriken', jp: '手裏剣' },
};
const SV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">';
const WPN_SVG = {
  fists: SV + '<path d="M6 10.5V8a1.5 1.5 0 0 1 3 0v2M9 10V7a1.5 1.5 0 0 1 3 0v3M12 10V7.5a1.5 1.5 0 0 1 3 0V10M15 10V8.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5A5.5 5.5 0 0 1 6 14.5v-4z"/><path d="M6 12.5h5a1.5 1.5 0 0 0 0-3H9"/></svg>',
  bat: SV + '<path d="M4.2 19.8 3.4 19a1 1 0 0 1 0-1.4l.5-.5 2 2-.5.5a1 1 0 0 1-1.2.2z"/><path d="m5.9 19.1 1.3-1.3L17 9.6c1.3-1.1 2.4-3.4 3.2-4.6.3-.5 0-1.1-.6-1.2-1.2.6-3.5 1.9-4.6 3.2l-8.2 9.8-1.3 1.3"/></svg>',
  bokken: SV + '<path d="M4 20 6.6 17.4"/><path d="m8.2 15.8 11-11c.4-.4.9-.6 1.3-.6-.1.5-.2.9-.6 1.3l-11 11"/><ellipse cx="7.4" cy="16.6" rx="2.6" ry="1.1" transform="rotate(-45 7.4 16.6)"/></svg>',
  katana: SV + '<path d="M3.8 20.2 7 17"/><path d="m4.9 18.1.9.9M6 17l.9.9"/><path d="M5.4 15.4 8.6 18.6"/><path d="M8 16C12.5 11.5 16.5 7.6 20.6 3.4 19.4 8 15 12.6 9.6 17.6"/></svg>',
  shuriken: SV + '<path d="M12 2.8 13.6 10.4 21.2 12 13.6 13.6 12 21.2 10.4 13.6 2.8 12 10.4 10.4Z"/><circle cx="12" cy="12" r="1.6"/></svg>',
};
const MED_SVG = '<svg viewBox="0 0 10 10"><path fill="currentColor" d="M3.6 0h2.8v3.6H10v2.8H6.4V10H3.6V6.4H0V3.6h3.6z"/></svg>';
// status words over an NPC (my own wording; quiet, not a cheer)
const ST_DOWN = ['気絶', 'KNOCKED OUT'], ST_DEAD = ['動かない', 'NOT MOVING'];
const CRIME_TXT = {
  assault: ['通報 · Reported — assault', 'Someone saw that.'],
  weapon: ['通報 · Reported — weapon out', 'A passer-by is on the phone.'],
  kill: ['通報 · Reported — fatal assault', 'The whole street saw it.'],
  body: ['通報 · Reported — body found', 'Somebody found them.'],
};
const WP_COL = '#c99bff';
const KIND_COL = { mission: '#ff4fa8', taxi: '#ffd84a', courier: '#ff9a3c', race: '#62f0ff', garage: '#7dffa8', target: '#ff4a3a', dropoff: '#ffd84a', pickup: '#ffd84a' };
const POI_ICON = {
  koban: { g: '交', c: '#7fa8ff', n: 'Koban' }, hospital: { g: '医', c: '#ff8a8a', n: 'Hospital' },
  ramen: { g: '麺', c: '#ffc46b', n: 'Ramen Tatsu' }, garage: { g: '修', c: '#7dffa8', n: 'Body shop' },
  taxi: { g: 'タ', c: '#ffd84a', n: 'Taxi rank' }, courier: { g: '配', c: '#ff9a3c', n: 'Courier depot' },
  race: { g: '旗', c: '#62f0ff', n: 'Canal Sprint' }, shrine: { g: '社', c: '#ff6a58', n: 'Shrine' },
  station: { g: '駅', c: '#e6e9f5', n: 'Station' },
};

// ───────────────────────── state ─────────────────────────
let root, hud, title, pauseEl, mapEl, fpsEl;
const E = {};             // HUD element refs
let mapCanvas = null;     // prerendered city map
const MAP = { x0: -300, x1: 300, z0: -300, z1: 320, s: 2 };
const mx = x => (x - MAP.x0) * MAP.s, my = z => (z - MAP.z0) * MAP.s;
let mmCtx = null, mmDpr = 1, mmZoom = 1.5, bigCtx = null, bigT = 0;
let shownMoney = 0, moneyTarget = 0;
let district = null, districtT = 0;
let vehShown = null, vehNameT = 0, radioT = 0;
let hpLast = 100, hpT = 0;
let subQ = [], subT = 0, subCur = null;
let mStartT = 0, slabT = 0;
let overT = -1, overKind = null;
let heatWhyT = 0, heatLvl = -1, lastGHeat = -1;
let hudHidden = false, fpsOn = false, fpsAcc = 0, fpsN = 0, fpsT = 0;
let mapOpen = false, started = false, introDone = false;
const _dir = { x: 0, z: 1 };
const DIST_C = {};
// v2: GPS + waypoint + modes
let waypoint = null;                    // {x, z} set on the full map
const route = { pts: null, dist: 0, t: 9, px: 1e9, pz: 1e9, tx: 1e9, tz: 1e9, key: '', col: '#ffc46b', label: '' };
const _tgt = { x: 0, z: 0, col: '', label: '', key: '' };
let modeSel = 0, padY = 0, mmAcc = 1, lastModal = false, lastPhoto = false;
// v2.1
let mmCss = 200, mmCssT = 0, mmHead = 0, mmHeadOk = false, lastDev = '', lastCar = null, lastTouch = null, stackT = 0, relT = 0;
let extPrompt = null, extCode = null, promptKey = '', hintKey = '', lastModalId = '';
const _kbds = [];
/** v2.1: show a prompt line for another module (html with an optional leading <kbd>KEY</kbd>; code = key to press when
 * tapped on touch). null clears it. The HUD's own prompts (get in a car …) win when both exist. */
export function setPrompt(html, code) { extPrompt = html || null; extCode = code || null; }
const BLD = () => (buildings && Array.isArray(buildings.BUILDINGS) ? buildings.BUILDINGS : []);
const ROOMS_ = () => (Array.isArray(layout.ROOMS) ? layout.ROOMS : []);

// ───────────────────────── fonts ─────────────────────────
function loadFonts() {
  if (document.getElementById('yk-fonts')) return;
  const a = el('link'); a.rel = 'preconnect'; a.href = 'https://fonts.googleapis.com'; document.head.appendChild(a);
  const b = el('link'); b.rel = 'preconnect'; b.href = 'https://fonts.gstatic.com'; b.crossOrigin = ''; document.head.appendChild(b);
  const l = el('link'); l.id = 'yk-fonts'; l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Jost:wght@300;400;600&family=Shippori+Mincho:wght@600;800&family=Yuji+Syuku&family=Zen+Kaku+Gothic+New:wght@400;700&display=swap';
  document.head.appendChild(l);
}

// ───────────────────────── Tokyo Tower on the maps (round 3) ─────────────────────────
// where it stands: tower.TOWER when tower.js is in, else layout.POI.tower / TOWER_SITE (a stand-in until then)
const TW = { x: 0, z: 0, ok: false, leg: 21, n: 'Tokyo Tower', jp: '東京タワー' };
function towerInfo() {
  const T = tower && tower.TOWER, P = POI && POI.tower, S = layout.TOWER_SITE;
  if (T && isFinite(T.x) && isFinite(T.z)) { TW.x = T.x; TW.z = T.z; TW.ok = true; }
  else if (P && isFinite(P.x)) { TW.x = P.x; TW.z = P.z; TW.ok = true; }
  else if (S && isFinite(S.cx)) { TW.x = S.cx; TW.z = S.cz; TW.ok = true; }
  if (S && isFinite(S.x0)) TW.leg = Math.max(12, Math.min(S.x1 - S.x0, S.z1 - S.z0) * 0.34);
  if (T && isFinite(T.legSpread)) TW.leg = T.legSpread;
  if (P && P.jp) TW.jp = P.jp;
  return TW;
}
// the plaza and the four splayed legs from above, baked into the city map (the tower block is kind 'T': no footprints)
function drawTowerPlaza(g, s) {
  const S = layout.TOWER_SITE; if (!S) return;
  const t = towerInfo(), L = t.leg;
  const X = v => (v - MAP.x0) * s, Y = v => (v - MAP.z0) * s;
  g.fillStyle = '#2b2522'; g.fillRect(X(S.x0), Y(S.z0), (S.x1 - S.x0) * s, (S.z1 - S.z0) * s);
  g.strokeStyle = 'rgba(255,200,160,.07)'; g.lineWidth = 1;   // paving grid
  for (let x = S.x0 + 4; x < S.x1; x += 4) { g.beginPath(); g.moveTo(X(x), Y(S.z0)); g.lineTo(X(x), Y(S.z1)); g.stroke(); }
  for (let z = S.z0 + 4; z < S.z1; z += 4) { g.beginPath(); g.moveTo(X(S.x0), Y(z)); g.lineTo(X(S.x1), Y(z)); g.stroke(); }
  // base building under the legs
  g.fillStyle = '#3a2e29'; g.fillRect(X(t.x - L * 0.72), Y(t.z - L * 0.55), L * 1.44 * s, L * 1.1 * s);
  // lattice seen from above: the leg square, diagonals to the shaft, the shaft
  g.strokeStyle = 'rgba(255,140,80,.85)'; g.lineWidth = 1.4 * s * 0.5 + 1;
  g.strokeRect(X(t.x - L), Y(t.z - L), 2 * L * s, 2 * L * s);
  g.beginPath(); g.moveTo(X(t.x - L), Y(t.z - L)); g.lineTo(X(t.x + L), Y(t.z + L)); g.moveTo(X(t.x + L), Y(t.z - L)); g.lineTo(X(t.x - L), Y(t.z + L)); g.stroke();
  g.strokeStyle = 'rgba(255,170,120,.5)'; g.strokeRect(X(t.x - L * 0.45), Y(t.z - L * 0.45), 0.9 * L * s, 0.9 * L * s);
  g.fillStyle = '#ff7a3c';
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.fillRect(X(t.x + sx * L) - 3 * s, Y(t.z + sz * L) - 3 * s, 6 * s, 6 * s);
  g.fillStyle = '#ffd2b0'; g.beginPath(); g.arc(X(t.x), Y(t.z), 2.6 * s, 0, 7); g.fill();
}
// a small line-drawn tower (my own glyph: splayed legs, two decks, mast) on a dark disc
function drawTowerIcon(g, x, y, r, D) {
  g.fillStyle = 'rgba(6,8,14,.88)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.strokeStyle = '#ff8a4c'; g.lineWidth = 1.2 * D; g.stroke();
  const h = r * 0.78, w = r * 0.5;
  g.lineWidth = Math.max(1, 1.15 * D); g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - w, y + h); g.quadraticCurveTo(x - w * 0.18, y + h * 0.1, x - w * 0.1, y - h * 0.55);
  g.moveTo(x + w, y + h); g.quadraticCurveTo(x + w * 0.18, y + h * 0.1, x + w * 0.1, y - h * 0.55);
  g.moveTo(x, y - h * 0.55); g.lineTo(x, y - h);
  g.moveTo(x - w * 0.42, y + h * 0.22); g.lineTo(x + w * 0.42, y + h * 0.22);   // main deck
  g.moveTo(x - w * 0.2, y - h * 0.3); g.lineTo(x + w * 0.2, y - h * 0.3);       // top deck
  g.stroke(); g.lineCap = 'butt';
}

// ───────────────────────── prerendered map ─────────────────────────
function buildMap() {
  const W = Math.round((MAP.x1 - MAP.x0) * MAP.s), H = Math.round((MAP.z1 - MAP.z0) * MAP.s), s = MAP.s;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const R = (x0, z0, x1, z1, col) => { g.fillStyle = col; g.fillRect(mx(x0), my(z0), (x1 - x0) * s, (z1 - z0) * s); };
  // city beyond the wall
  g.fillStyle = '#090a10'; g.fillRect(0, 0, W, H);
  const r = rng(7171);
  for (let k = 0; k < 420; k++) { // far blocks texture
    const x = MAP.x0 + r() * (MAP.x1 - MAP.x0), z = MAP.z0 + r() * (MAP.z1 - MAP.z0);
    if (x > -262 && x < 262 && z > -262) continue;
    R(x, z, x + 6 + r() * 14, z + 6 + r() * 14, r() < 0.5 ? '#0d0f16' : '#0b0c13');
  }
  // perimeter sidewalks + promenade
  R(-PERIM.wall, -PERIM.wall, PERIM.wall, PERIM.waterZ0, '#1f2330');
  // canal
  R(MAP.x0, PERIM.waterZ0, MAP.x1, Math.min(PERIM.waterZ1, MAP.z1), '#0a2236');
  g.strokeStyle = 'rgba(120,200,255,.10)'; g.lineWidth = 1;
  for (let z = PERIM.waterZ0 + 4; z < MAP.z1; z += 5) { g.beginPath(); g.moveTo(0, my(z)); g.lineTo(W, my(z)); g.stroke(); }
  g.strokeStyle = 'rgba(150,170,200,.6)'; g.beginPath(); g.moveTo(mx(-PERIM.wall), my(PERIM.promenadeZ)); g.lineTo(mx(PERIM.wall), my(PERIM.promenadeZ)); g.stroke();
  // road base inside the bound
  R(BOUND.x0, BOUND.z0, BOUND.x1, BOUND.z1, '#4b5168');
  for (const rd of XROADS) if (rd.cls === 'avenue') R(rd.c - rd.hw, BOUND.z0, rd.c + rd.hw, BOUND.z1, '#5d6684');
  for (const rd of ZROADS) if (rd.cls === 'avenue') R(BOUND.x0, rd.c - rd.hw, BOUND.x1, rd.c + rd.hw, '#5d6684');
  // centre lines
  g.setLineDash([3 * s, 3 * s]); g.strokeStyle = 'rgba(230,236,255,.22)'; g.lineWidth = 1;
  for (const rd of XROADS) { g.beginPath(); g.moveTo(mx(rd.c), my(BOUND.z0)); g.lineTo(mx(rd.c), my(BOUND.z1)); g.stroke(); }
  for (const rd of ZROADS) { g.beginPath(); g.moveTo(mx(BOUND.x0), my(rd.c)); g.lineTo(mx(BOUND.x1), my(rd.c)); g.stroke(); }
  g.setLineDash([]);
  // blocks
  const lotCol = { R: '#151821', M: '#161821', C: '#181a25', N: '#1b1520', O: '#141823', S: '#1d1416', P: '#10221a', T: '#26211e' };
  for (const b of BLOCKS) {
    R(b.x0, b.z0, b.x1, b.z1, '#262a39');
    const lx0 = b.x0 + SW, lx1 = b.x1 - SW, lz0 = b.z0 + SW, lz1 = b.z1 - SW;
    R(lx0, lz0, lx1, lz1, lotCol[b.kind] || '#151821');
    if (b.kind === 'P') {
      for (let k = 0; k < 60; k++) { g.fillStyle = r() < 0.5 ? '#173527' : '#1b3d2c'; g.beginPath(); g.arc(mx(lx0 + 3 + r() * (lx1 - lx0 - 6)), my(lz0 + 3 + r() * (lz1 - lz0 - 6)), (1.5 + r() * 2.5) * s, 0, 7); g.fill(); }
      g.strokeStyle = 'rgba(200,190,150,.18)'; g.lineWidth = 1.2 * s; g.beginPath(); g.moveTo(mx(lx0), my(b.cz)); g.quadraticCurveTo(mx(b.cx), my(lz0 + 10), mx(lx1), my(b.cz + 8)); g.stroke();
    } else if (b.kind === 'S') {
      for (let k = 0; k < 40; k++) { g.fillStyle = '#15281e'; g.beginPath(); g.arc(mx(lx0 + 2 + r() * (lx1 - lx0 - 4)), my(lz0 + 2 + r() * (lz1 - lz0 - 4)), (1.5 + r() * 2) * s, 0, 7); g.fill(); }
      R(b.cx - 1.5, lz0, b.cx + 1.5, b.cz, '#3a2a24');
      R(b.cx - 9, b.cz - 6, b.cx + 9, b.cz + 6, '#2c1c1c');
    } else if (b.kind === 'T') {
      try { drawTowerPlaza(g, s); } catch (e) { console.warn('[hud] tower plaza', e); }
    } else if (BLD().length) {
      for (const q of b.reserved) {
        if (q.use === 'koban') R(q.x0, q.z0, q.x1, q.z1, '#20304c');
        if (q.use === 'garage') R(q.x0, q.z0, q.x1, q.z1, '#1c3328');
      }
    } else {
      // building footprints: rows along each frontage, gives the map a dense texture
      const res = b.reserved;
      const free = (x0, z0, x1, z1) => !res.some(q => x1 > q.x0 && x0 < q.x1 && z1 > q.z0 && z0 < q.z1);
      const step = b.kind === 'O' || b.kind === 'C' ? 22 : 11;
      for (let x = lx0 + 0.6; x < lx1 - 4; ) {
        const w = Math.min(lx1 - 0.6 - x, step * (0.6 + r() * 0.8));
        for (const side of [0, 1]) {
          const d = Math.min((lz1 - lz0) / 2 - 0.6, (b.kind === 'O' || b.kind === 'C' ? 26 : 14) * (0.7 + r() * 0.5));
          const z0 = side ? lz1 - d : lz0 + 0.6, z1 = side ? lz1 - 0.6 : lz0 + d;
          if (free(x, z0, x + w, z1)) R(x + 0.4, z0, x + w - 0.4, z1, r() < 0.5 ? '#1e2130' : '#1b1e2b');
        }
        x += w + 0.2;
      }
      for (const q of res) {
        if (q.use === 'koban') R(q.x0, q.z0, q.x1, q.z1, '#20304c');
        if (q.use === 'garage') R(q.x0, q.z0, q.x1, q.z1, '#1c3328');
      }
    }
  }
  // real building footprints (buildings.BUILDINGS), shaded by height
  const bl = BLD();
  if (bl.length) {
    g.lineWidth = 1;
    for (const q of bl) {
      if (!(q.x1 > q.x0 && q.z1 > q.z0)) continue;
      const t = clamp((q.h || 10) / 110, 0, 1);
      const cr = Math.round(28 + 26 * t), cg = Math.round(31 + 28 * t), cb = Math.round(44 + 36 * t);
      g.fillStyle = `rgb(${cr},${cg},${cb})`;
      g.fillRect(mx(q.x0) + 0.5, my(q.z0) + 0.5, (q.x1 - q.x0) * s - 1, (q.z1 - q.z0) * s - 1);
      g.strokeStyle = `rgba(${150 + 60 * t | 0},${170 + 50 * t | 0},230,${0.16 + 0.22 * t})`;
      g.strokeRect(mx(q.x0) + 0.5, my(q.z0) + 0.5, (q.x1 - q.x0) * s - 1, (q.z1 - q.z0) * s - 1);
    }
  }
  // coin parking
  for (const p of PARKING) {
    R(p.x0, p.z0, p.x1, p.z1, '#2b3346');
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
    for (const sp of p.spots) { g.strokeRect(mx(sp.x) - 1.2 * s, my(sp.z) - 2.4 * s, 2.4 * s, 4.8 * s); }
  }
  // scramble diagonals
  const n = SCRAMBLE;
  g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 2 * s; g.setLineDash([1 * s, 1 * s]);
  g.beginPath(); g.moveTo(mx(n.x - n.hx), my(n.z - n.hz)); g.lineTo(mx(n.x + n.hx), my(n.z + n.hz));
  g.moveTo(mx(n.x + n.hx), my(n.z - n.hz)); g.lineTo(mx(n.x - n.hx), my(n.z + n.hz)); g.stroke(); g.setLineDash([]);
  // elevated railway
  R(MAP.x0, RAIL.z - RAIL.w / 2, MAP.x1, RAIL.z + RAIL.w / 2, '#161924');
  R(RAIL.platform.x0, RAIL.z + RAIL.w / 2, RAIL.platform.x1, RAIL.z + RAIL.w / 2 + 4, '#2e3345');
  g.strokeStyle = 'rgba(190,200,225,.75)'; g.lineWidth = 1;
  for (const o of [-2.2, 2.2]) { g.beginPath(); g.moveTo(0, my(RAIL.z + o)); g.lineTo(W, my(RAIL.z + o)); g.stroke(); }
  g.strokeStyle = 'rgba(190,200,225,.25)';
  for (let x = MAP.x0; x < MAP.x1; x += 2.5) { g.beginPath(); g.moveTo(mx(x), my(RAIL.z - 3.4)); g.lineTo(mx(x), my(RAIL.z + 3.4)); g.stroke(); }
  return c;
}

// ───────────────────────── DOM construction ─────────────────────────
function buildHUD() {
  hud = el('div', 'yk-hud', root);
  // top right
  const tr = el('div', 'yk-tr', hud); E.tr = tr;
  E.clock = el('div', 'yk-clock', tr); E.wx = el('span', '', E.clock); E.time = el('span', '', E.clock);
  E.money = el('div', 'yk-money', tr);
  E.moneyTxt = el('span', '', E.money);
  E.pops = el('div', 'yk-pops', E.money);
  E.heat = el('div', 'yk-heat idle', tr);
  E.lans = [];
  for (let k = 0; k < 5; k++) { const l = el('div', 'yk-lan', E.heat, '<i></i><s class="t"></s><u></u><em class="vert">夜</em><s class="b"></s>'); E.lans.push(l); }
  E.heatWhy = el('div', 'yk-heatwhy', tr);
  E.cats = el('div', 'yk-cats', tr, '<svg viewBox="0 0 16 16"><path fill="#ffc957" d="M3 6.5 3.6 2l2.3 2.2h4.2L12.4 2l.6 4.5c.6.7 1 1.6 1 2.6 0 2.9-2.7 4.9-6 4.9s-6-2-6-4.9c0-1 .4-1.9 1-2.6z"/><path fill="#c8131e" d="M4 10.6h8v1.1H4z"/></svg><span class="jp">招き猫</span><b></b>');
  E.catsN = E.cats.querySelector('b');
  E.alt = el('div', 'yk-alt', tr, '<span class="jp"></span><span class="m"></span>');
  E.altJ = E.alt.querySelector('.jp'); E.altM = E.alt.querySelector('.m');
  // objective
  E.obj = el('div', 'yk-obj', hud, '<div class="tag vert">任務</div><div class="body"><div class="tt"></div><div class="tx"></div><div class="meta"><span class="tm"></span><span class="pg"></span></div></div>');
  E.objTT = E.obj.querySelector('.tt'); E.objTX = E.obj.querySelector('.tx'); E.objTM = E.obj.querySelector('.tm'); E.objPG = E.obj.querySelector('.pg');
  // health
  E.hp = el('div', 'yk-hp', hud, `<div class="lb"><span>体力<span class="en"> · HEALTH</span><span class="mk">${MED_SVG}<b></b></span></span><span class="v"></span></div><div class="yk-bar"><i></i><b></b></div>`);
  E.hpBar = E.hp.querySelector('.yk-bar b'); E.hpWrap = E.hp.querySelector('.yk-bar'); E.hpV = E.hp.querySelector('.v');
  E.hpGhost = E.hp.querySelector('.yk-bar i'); E.mk = E.hp.querySelector('.mk'); E.mkN = E.mk.querySelector('b');
  // round 3: weapon slot (above the health bar; under it on touch), red edge when hurt, NPC tags + hit markers
  E.wpn = el('div', 'yk-wpn', hud, '<div class="strip"></div><div class="cur"><i class="ic"></i><div class="nm"><b></b><span></span></div><span class="am"></span></div>');
  E.wStrip = E.wpn.querySelector('.strip'); E.wIc = E.wpn.querySelector('.ic'); E.wJp = E.wpn.querySelector('.nm b');
  E.wEn = E.wpn.querySelector('.nm span'); E.wAm = E.wpn.querySelector('.am');
  E.hurt = el('div', 'yk-hurt', hud);
  E.runMk = el('div', 'yk-runmk', hud, '<b>走</b>RUN');   // round 3.1: run toggle on
  E.tags = el('div', 'yk-tags', hud);
  for (let i = 0; i < TAGN; i++) {
    const t = el('div', 'yk-tag', E.tags, '<div class="w"></div><div class="hb"><b></b></div>');
    TAGS.push({ el: t, w: t.querySelector('.w'), hbW: t.querySelector('.hb'), hb: t.querySelector('.hb b'), ped: null, t: 0, word: 0, hp: 100, max: 100, x: 0, z: 0, y: 1.7, sx: -1e4, sy: -1e4 });
  }
  for (let i = 0; i < HMN; i++) { const m = el('div', 'yk-hm', E.tags, '<i></i><i></i><i></i><i></i>'); HMS.push({ el: m, t: 0, x: 0, y: 0, z: 0 }); }
  // minimap
  const mm = el('div', 'yk-mm', hud); E.mm = mm;
  const cv = el('canvas', '', mm);
  mmDpr = Math.min(2, devicePixelRatio || 1);
  cv.width = 200 * mmDpr; cv.height = 200 * mmDpr;
  mmCtx = cv.getContext('2d');
  cv.addEventListener('click', () => { if (G.mode === 'play' && !G.modal) setMap(true); });
  E.gps = el('div', 'yk-gps', mm, '<i>導</i><span></span>');
  E.gpsT = E.gps.querySelector('span');
  E.road = el('div', 'yk-road', mm);
  // district
  E.dist = el('div', 'yk-dist', hud, '<div class="k vert"></div><div class="r"></div>');
  E.distK = E.dist.querySelector('.k'); E.distR = E.dist.querySelector('.r');
  // vehicle
  E.veh = el('div', 'yk-veh', hud, `<div class="radio"></div><div class="name"></div>
    <div class="row"><div class="yk-gear">N</div><div class="yk-spd">0</div><div class="yk-unit">KM/H</div></div>
    <div class="yk-sbar"><b></b><small>330</small></div>
    <div class="yk-style"><div class="d"></div><div class="n jp"></div></div>
    <div class="yk-nitro none"><div class="lb"><span>ニトロ · NITRO</span><span class="v"></span></div><div class="yk-bar"><b></b></div></div>
    <div class="dmg"><div class="lb"><span>車体 · BODY</span><span class="v"></span></div><div class="yk-bar"><b></b></div></div>`);
  E.vRadio = E.veh.querySelector('.radio'); E.vName = E.veh.querySelector('.name'); E.vGear = E.veh.querySelector('.yk-gear');
  E.styleD = E.veh.querySelector('.yk-style .d'); E.styleN = E.veh.querySelector('.yk-style .n');
  E.sBar = E.veh.querySelector('.yk-sbar b');
  E.nitro = E.veh.querySelector('.yk-nitro'); E.nitroB = E.nitro.querySelector('.yk-bar b'); E.nitroV = E.nitro.querySelector('.v');
  E.vSpd = E.veh.querySelector('.yk-spd'); E.vDmg = E.veh.querySelector('.dmg b'); E.vDmgWrap = E.veh.querySelector('.dmg .yk-bar'); E.vDmgV = E.veh.querySelector('.dmg .v');
  // prompt, subtitles, toasts
  E.prompt = el('div', 'yk-prompt', hud);
  E.hint = el('div', 'yk-hint', hud);
  E.tip = el('div', 'yk-tip', hud);
  E.bust = el('div', 'yk-bust', hud, '<div class="t"><b>逮捕</b>Police on you — keep moving!</div><div class="yk-bar"><b></b></div>');
  E.bustBar = E.bust.querySelector('.yk-bar b');
  E.sub = el('div', 'yk-sub', hud);
  E.toasts = el('div', 'yk-toasts', root);
  // photo mode: time of day (photo.js owns the rest of the photo UI)
  E.ptime = el('div', 'yk-ptime', root, '<span class="l">時刻 TIME <span class="yk-kbonly">· N</span><span class="yk-padonly">· RB</span></span>');
  E.ptBtns = PTIMES.map(([n, jp, h], i) => { const b = el('button', '', E.ptime, `${jp}<small>${n}</small>`); b.onclick = () => { setPhotoTime(i); b.blur(); }; return b; });
  // banners
  E.mstart = el('div', 'yk-mstart', hud, '<div class="k vert">依頼</div><div class="bar"></div><div><div class="t"></div><div class="x"></div></div>');
  E.slab = el('div', 'yk-slab', hud, '<div class="s"><div class="k"></div><div class="seal">夜行</div></div><div class="info"><div class="h"></div><div class="t"></div><div class="x"></div><div class="rw"></div></div>');
  // overlays (outside hud so F1 does not hide them)
  E.over = el('div', 'yk-over', root, '<div class="vig"></div><div class="blk"></div><div class="c"><div class="k"></div><div class="e"><b></b><span></span></div></div>');
  E.overK = E.over.querySelector('.k'); E.overB = E.over.querySelector('.e b'); E.overS = E.over.querySelector('.e span');
  E.end = el('div', 'yk-end', root, `<div class="c"><div class="k">夜行</div><div class="bar"></div><div>
    <div class="t">YAK<span class="o">O</span></div><div class="s">TOKYO AFTER DARK · 完</div>
    <div class="l">Tatsu made the last train. The stall, the sign and the whole wet ward are yours.<br>Story complete — thank you for playing.</div>
    <div class="f">Free roam · taxi fares · parcels · Canal Sprint · 12 lucky cats</div></div></div>`);
}

function buildMapOverlay() {
  mapEl = el('div', 'yk-map', root);
  const cv = el('canvas', '', mapEl);
  bigCtx = cv.getContext('2d');
  cv.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); mapTap(e.clientX, e.clientY); });
  mapEl.addEventListener('pointerdown', e => { if (e.target === mapEl) setMap(false); }); // tap outside the map closes it
  const side = el('div', 'side', mapEl);
  el('div', 'ttl vert', side, '灯町区');
  const leg = el('div', 'leg', side);
  const sw = (bg, t) => `<div><i class="sw" style="background:${bg}"></i>${t}</div>`;
  const gl = (g, c, t) => `<div><i style="color:${c}">${g}</i>${t}</div>`;
  let h = '<div class="h2" style="margin-top:0">LEGEND · 凡例</div>';
  h += `<div><i style="color:#62f0ff;border:0">▲</i>You</div>`;
  h += `<div><i style="color:${WP_COL};border:0">◆</i>Waypoint</div>`;
  h += sw(`linear-gradient(90deg,${WP_COL},#ffc46b)`, 'GPS route');
  h += sw('#ff4fa8', 'Story job · Tatsu');
  h += sw('#ffd84a', 'Taxi fares');
  h += sw('#ff9a3c', 'Parcels');
  h += sw('#ff4a3a', 'Target');
  h += gl('猫', '#ffcf5a', 'Lucky cat');
  h += sw('linear-gradient(90deg,#ff3b3b 50%,#4a7bff 50%)', 'Police');
  h += '<div class="h2">WALK IN · 店</div>';
  const seen = {};
  for (const k in ROOM_ICON) { const p = ROOM_ICON[k]; if (p.tower || seen[p.g]) continue; seen[p.g] = 1; h += gl(p.g, p.c, p.n); }
  h += gl('<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M3.5 15C6.5 9 7.4 6 7.6 2.5M12.5 15C9.5 9 8.6 6 8.4 2.5M8 2.5V.5M5.4 10.5h5.2M6.6 6h2.8"/></svg>', '#ff8a4c', 'Tokyo Tower');
  h += '<div class="h2">PLAY · 遊び</div>';
  for (const k of ['trial', 'drift', 'trap', 'pursuit', 'job']) { const p = TYPE_ICON[k]; h += gl(p.g, p.c, p.n); }
  h += '<div class="h2">CITY · 街</div>';
  for (const k in POI_ICON) { const p = POI_ICON[k]; h += gl(p.g, p.c, p.n); }
  h += gl('P', '#c9d2ea', 'Coin parking');
  h += sw('#0a2236;outline:1px solid #2a5577', 'Canal');
  h += sw('repeating-linear-gradient(90deg,#c0c8e0 0 2px,#161924 2px 5px)', 'Railway');
  h += '<div class="hint"><span class="yk-kbonly">Click the map to set a waypoint · click it again to clear · M / Esc close</span>'
    + '<span class="yk-touchonly">Tap the map to set a waypoint · tap it again to clear · tap outside to close</span>'
    + '<span class="yk-padonly">Stick moves the cursor · Ⓐ set / clear waypoint · Ⓑ close</span></div>';
  leg.innerHTML = h;
  E.wpClr = el('button', 'yk-btn wpclr', leg, 'Clear waypoint');
  E.wpClr.onclick = () => { setWaypoint(null); E.wpClr.blur(); };
  const cl = el('button', 'yk-btn close', leg, 'Close · 閉じる');
  cl.onclick = () => { setMap(false); cl.blur(); };
}

function buildTitle() {
  title = el('div', 'yk-title', root);
  el('div', 'shade', title);
  const wrap = el('div', 'wrap', title);
  el('div', 'logo', wrap, '夜行');
  const col = el('div', 'col', wrap);
  el('div', 'en', col, 'YAK<span class="o">O</span>');
  el('div', 'sub', col, 'Tokyo After Dark');
  el('div', 'rule', col);
  el('div', 'blurb', col, 'One ward, one long wet night. Borrow a car, learn the streets, keep the lanterns dark.');
  const list = el('div', 'yk-modes', col);
  E.modes = MODES.map(([id, k, n, d], i) => {
    const b = el('button', 'yk-mode ' + id, list, `<span class="k">${k}</span><span class="n">${n}</span><span class="d">${d}</span>`);
    b.onclick = () => { b.blur(); startMode(id); };
    b.onpointerenter = () => selMode(i);
    b.addEventListener('focus', () => selMode(i));
    return b;
  });
  selMode(0);
  el('div', 'yk-new', col, '<b>v3</b>Tokyo Tower · weapons · twenty shops');
  el('div', 'hint', col, '<span class="yk-kbonly">Enter starts the story · ↑ ↓ choose</span><span class="yk-padonly">Ⓐ starts · stick chooses</span><span class="yk-touchonly">Tap a mode to start</span>');
  const col2 = el('div', 'col2', wrap);
  const q = el('div', '', col2); el('div', 'yk-lbl', q, 'Quality · 画質');
  E.qTitle = qualitySeg(q);
  const k = el('div', '', col2); el('div', 'yk-lbl', k, 'Controls · 操作'); k.insertAdjacentHTML('beforeend', keysHTML());
  col2.insertAdjacentHTML('beforeend', inputNoteHTML());
  el('div', 'foot', title, 'an original game');
  el('div', 'deco', title, '東京・夜の街');
}
function selMode(i) {
  i = (i + MODES.length) % MODES.length;
  if (i !== modeSel && G.mode === 'title') G.emit('ui', { type: 'move' });
  modeSel = i;
  if (E.modes) E.modes.forEach((b, k) => on(b, k === i, 'sel'));
}
function startMode(mode) {
  if (G.mode !== 'title') return;
  G.sandbox = mode === 'free';
  G.emit('ui', { type: 'select' });
  G.startGame();
  G.emit('quickstart', { mode });
}

function qualitySeg(parent) {
  const seg = el('div', 'yk-seg', parent);
  const btns = [];
  for (const lv of ['low', 'medium', 'high']) {
    const b = el('button', '', seg, lv);
    b.onclick = () => { setQuality(lv); b.blur(); };
    b.dataset.lv = lv; btns.push(b);
  }
  seg._btns = btns;
  return seg;
}
function syncQuality() {
  for (const seg of [E.qTitle, E.qPause]) if (seg) for (const b of seg._btns) on(b, b.dataset.lv === G.quality.level, 'sel');
}
function setQuality(level) {
  const Q = G.quality;
  if (fn(env, 'setQuality')) call(env, 'setQuality', level);
  else {
    Q.level = level;
    Q.density = level === 'low' ? 0.45 : level === 'medium' ? 0.75 : 1;
    Q.reflections = level !== 'low'; Q.shadows = level !== 'low'; Q.bloom = true;
  }
  Q.level = level;
  store.set('quality', level);
  try { dispatchEvent(new Event('resize')); } catch (_) { /* */ }
  syncQuality();
}

function buildPause() {
  pauseEl = el('div', 'yk-pause', root);
  const pn = el('div', 'pn', pauseEl);
  el('div', 'vt', pn, '一時停止');
  const cols = el('div', 'cols', pn);
  const c1 = el('div', 'c1', cols);
  el('div', 'h', c1, 'Paused');
  const res = el('button', 'yk-btn resume', c1, 'Resume · 再開');
  res.onclick = () => G.setPaused(false);
  const r2 = el('div', 'row2', c1);
  const chal = el('button', 'yk-btn', r2, 'Challenges · 挑戦');
  chal.onclick = () => { chal.blur(); G.setPaused(false); G.emit('ui', { type: 'select' }); G.emit('menu', { open: 'challenges' }); };
  const pho = el('button', 'yk-btn', r2, 'Photo mode · 写真');
  pho.onclick = () => { pho.blur(); G.setPaused(false); G.emit('ui', { type: 'select' }); G.emit('menu', { open: 'photo' }); };
  const ng = el('button', 'yk-btn yk-newg', c1, 'New game · 最初から');
  let ngArm = 0;
  ng.onclick = () => {
    ng.blur();
    if (Date.now() - ngArm > 4000) { ngArm = Date.now(); ng.classList.add('arm'); txt(ng, 'Click again: erase progress'); setTimeout(() => { if (Date.now() - ngArm >= 3900) { ng.classList.remove('arm'); txt(ng, 'New game · 最初から'); } }, 4000); return; }
    ngArm = 0; ng.classList.remove('arm'); txt(ng, 'New game · 最初から');
    call(missions, 'resetSave');
    tipsSeen = {}; store.set('tips', {}); tipQ.length = 0;
    G.setPaused(false);
    if (G.player && G.player.inVehicle) G.player.inVehicle.speed = 0;
    toast('New game', 'Progress and money reset. Your car waits in the coin parking.', 4000);
    tip('foot', 1.5);
  };
  E.newGame = ng;
  const q = el('div', '', c1); el('div', 'yk-lbl', q, 'Quality · 画質'); E.qPause = qualitySeg(q);
  const v = el('div', '', c1); el('div', 'yk-lbl', v, 'Volume · 音量');
  const rg = el('input', 'yk-range', v); rg.type = 'range'; rg.min = 0; rg.max = 1; rg.step = 0.01; rg.value = store.get('volume', 0.8);
  rg.oninput = () => { call(audio, 'setVolume', +rg.value); store.set('volume', +rg.value); };
  const t = el('div', '', c1); el('div', 'yk-lbl', t, 'Time of day · 時刻');
  const ts = el('div', 'yk-seg', t);
  for (const [n, h] of [['Dusk', 18.6], ['Night', 21.5], ['Late', 1.5], ['Dawn', 5.2], ['Day', 13]]) {
    const b = el('button', '', ts, n); b.onclick = () => { call(env, 'setTime', h); b.blur(); };
  }
  const w = el('div', '', c1); el('div', 'yk-lbl', w, 'Weather · 天気');
  const ws = el('div', 'yk-seg', w);
  for (const [n, r] of [['Clear', 0], ['Drizzle', 0.35], ['Downpour', 1]]) {
    const b = el('button', '', ws, n); b.onclick = () => { call(env, 'setWeather', r); call(env, 'update', 0); b.blur(); };
  }
  const c2 = el('div', 'c2', cols);
  el('div', 'yk-lbl', c2, 'Controls · 操作');
  c2.insertAdjacentHTML('beforeend', keysHTML());
  el('div', 'yk-lbl kbonly yk-kbonly', c2, '<br>F1 hide HUD · F3 stats');
  c2.insertAdjacentHTML('beforeend', inputNoteHTML());
}

// ───────────────────────── events ─────────────────────────
let catsShown = -1, nearShownT = 0, driftKey = '';
function extrasUpdate(ex) {
  if (!ex || !E.cats) return;
  // lucky-cat counter, once the first one is found
  if (ex.cats !== catsShown) {
    const bump = catsShown >= 0 && ex.cats > catsShown;
    catsShown = ex.cats;
    txt(E.catsN, ex.cats + ' / ' + ex.catsTotal);
    on(E.cats, ex.cats > 0); on(E.cats, ex.cats >= ex.catsTotal, 'all');
    if (bump) { E.cats.classList.remove('bump'); void E.cats.offsetWidth; E.cats.classList.add('bump'); }
  }
  // drift counter / bank / lost
  let k = '', h = '';
  if (ex.drift > 0) { k = 'b'; h = '<span>ドリフト</span>' + yen(ex.drift); }
  else if (ex.driftState === 'bank') { k = 'bank'; h = '<span>ドリフト</span>+' + yen(ex.driftLast); }
  else if (ex.driftState === 'lost') { k = 'lost'; h = '<span>ドリフト</span>失敗'; }
  if (E.styleD) {
    if (h) htm(E.styleD, h);
    on(E.styleD, !!h); on(E.styleD, k === 'bank', 'bank'); on(E.styleD, k === 'lost', 'lost');
    driftKey = k;
  }
  // near-miss popup (restart the animation on every new one)
  if (E.styleN && ex.nearT > nearShownT + 0.05) {
    txt(E.styleN, 'ニアミス +' + yen(ex.nearPay));
    E.styleN.classList.remove('on'); void E.styleN.offsetWidth; E.styleN.classList.add('on');
  }
  nearShownT = ex.nearT;
}
function toast(text, sub = '', ms = 3500) {
  text = devText(text); sub = devText(sub);
  const t = el('div', 'yk-toast', E.toasts, esc(text) + (sub ? '<small>' + esc(sub) + '</small>' : ''));
  const max = innerHeight < 520 ? 2 : 3;
  while (E.toasts.children.length > max) E.toasts.firstChild.remove();
  stackT = 0;   // re-stack under the objective at once
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 500); }, Math.max(1200, ms || 3500));
}
function cashPop(d) {
  if (!d || !d.amount) return;
  const p = el('div', 'yk-pop ' + (d.amount > 0 ? 'plus' : 'minus'), E.pops, (d.amount > 0 ? '+' : '−') + yen(d.amount) + (d.reason ? '<small>' + esc(d.reason) + '</small>' : ''));
  const n = E.pops.children.length; p.style.top = ((n - 1) % 3) * 24 + 'px';
  setTimeout(() => p.remove(), 2300);
}
function missionEvent(d) {
  if (!d) return;
  const st = d.state;
  if (st === 'start') {
    subQ.length = 0; // chatter left over from an earlier job
    txt(E.mstart.querySelector('.t'), d.title || 'New job');
    txt(E.mstart.querySelector('.x'), d.text || '');
    on(E.mstart, true); mStartT = 4.2;
  } else if (st === 'update') {
    if (d.text) toast(d.text, d.title || '', 3000);
  } else if (st === 'pass' || st === 'fail') {
    const pl = G.player;
    if (overT >= 0 || (pl && (pl.dead || pl.state === 'busted'))) { pendingSlab = d; on(E.slab, false); slabT = 0; return; } // busted / wasted screen up: show the result once it lifts
    const pass = st === 'pass', now = performance.now();
    for (let i = subQ.length - 1; i >= 0; i--) if (!(now - (subQ[i].at || 0) < 400)) subQ.splice(i, 1); // keep only the closing line
    E.slab.classList.toggle('pass', pass); E.slab.classList.toggle('fail', !pass);
    txt(E.slab.querySelector('.k'), pass ? '完了' : '失敗');
    txt(E.slab.querySelector('.h'), pass ? 'Job done' : 'Job failed');
    txt(E.slab.querySelector('.t'), d.title || '');
    txt(E.slab.querySelector('.x'), d.text || '');
    txt(E.slab.querySelector('.rw'), pass && d.reward ? '+' + yen(d.reward) : '');
    on(E.mstart, false);
    on(E.slab, false); void E.slab.offsetWidth; on(E.slab, true); slabT = 5; stackT = 0;
  }
}
let pendingSlab = null, endT = 0;
function overlay(kind, d) {
  overKind = kind; overT = 0;
  E.over.classList.remove('busted', 'wasted', 'dark');
  E.over.classList.add(kind);
  txt(E.overK, kind === 'busted' ? '逮捕' : '力尽きた');
  txt(E.overB, kind === 'busted' ? 'ARRESTED' : 'DOWN FOR THE NIGHT');
  const fee = kind === 'busted' ? (d && d.fine != null ? d.fine : Math.round(Math.max(0, G.money || 0) * 0.15)) : Math.round(Math.max(0, G.money || 0) * 0.1);
  txt(E.overS, kind === 'busted'
    ? 'The koban has questions. Lots of them.' + (fee > 0 ? ' · Fine ' + yen(fee) : '') + ' · released at 灯町交番'
    : 'Somebody called an ambulance. Somebody else filmed it.' + (fee > 0 ? ' · Hospital bill ' + yen(fee) : '') + ' · waking up at 汐見病院');
  on(E.over, true);
}
function clearOverlay() {
  if (overT < 0) return;
  overT = -1; overKind = null;
  on(E.over, false);
  if (pendingSlab) { const d = pendingSlab; pendingSlab = null; setTimeout(() => missionEvent(d), 500); }
  setTimeout(() => { if (overT < 0) E.over.classList.remove('dark'); }, 900);
}
function setHeat(level, prev, evading) {
  level = clamp(Math.floor(level || 0), 0, 5);
  if (level === heatLvl) return;
  for (let k = 0; k < 5; k++) {
    const lit = k < level, l = E.lans[k];
    if (lit && !l.classList.contains('lit') && heatLvl >= 0) { l.classList.add('ign'); setTimeout(() => l.classList.remove('ign'), 950); }
    on(l, lit, 'lit');
  }
  on(E.heat, level === 0, 'idle');
  heatLvl = level;
}
// first-minute tips: each shown once (remembered in localStorage), queued, a few seconds apart
// each tip: one string, or {kb, pad, touch} — chosen by the device in use when it shows
const SEP = '<span class="sep">·</span>';
const TIPS = {
  foot: {
    kb: `<kbd>W</kbd> walk${SEP}<kbd>Shift</kbd> run on / off${SEP}<kbd>Space</kbd> jump (hold: higher)${SEP}<kbd>J</kbd> attack${SEP}<kbd>Q</kbd> weapon`,
    pad: `<kbd>L stick</kbd> walk${SEP}<kbd>Ⓑ</kbd> run on / off${SEP}<kbd>Ⓐ</kbd> jump (hold: higher)${SEP}<kbd>Ⓧ</kbd> attack${SEP}<kbd>LT</kbd> weapon`,
    touch: `Left thumb walks${SEP}<kbd>RUN 走</kbd> run on / off${SEP}hold <kbd>JUMP</kbd> to jump higher`,
  },
  // round 3.1: run is a toggle now (once for players who saw the old foot line)
  run: {
    kb: `<kbd>Shift</kbd> run on / off — no need to hold it`,
    pad: `<kbd>Ⓑ</kbd> run on / off — no need to hold it`,
    touch: `<kbd>RUN 走</kbd> tap: run on / off`,
  },
  car: {
    kb: `Follow the <span class="jp">車</span> arrow to your car${SEP}<kbd>F</kbd> get in`,
    pad: `Follow the <span class="jp">車</span> arrow to your car${SEP}<kbd>Ⓨ</kbd> get in`,
    touch: `Follow the <span class="jp">車</span> arrow to your car${SEP}<kbd>ENTER 乗</kbd> get in`,
  },
  drive: {
    kb: `<kbd>W</kbd> drive${SEP}<kbd>S</kbd> brake / reverse${SEP}<kbd>Space</kbd> handbrake${SEP}<kbd>Shift</kbd> nitro${SEP}<kbd>F</kbd> get out`,
    pad: `<kbd>RT</kbd> gas${SEP}<kbd>LT</kbd> brake / reverse${SEP}<kbd>Ⓐ</kbd> handbrake${SEP}<kbd>RB</kbd> nitro${SEP}<kbd>Ⓨ</kbd> get out`,
    touch: `<kbd>GAS</kbd> <kbd>BRAKE</kbd> pedals${SEP}left thumb steers${SEP}<kbd>BOOST</kbd> nitro`,
  },
  drive2: {
    kb: `<kbd>R</kbd> radio${SEP}<kbd>C</kbd> camera${SEP}<kbd>M</kbd> map${SEP}<kbd>V</kbd> photo${SEP}<kbd>Esc</kbd> pause`,
    pad: `<kbd>▲</kbd> radio${SEP}<kbd>◀</kbd> camera${SEP}<kbd>Back</kbd> map${SEP}<kbd>R3</kbd> photo${SEP}<kbd>Start</kbd> pause`,
    touch: `<kbd>♪</kbd> radio${SEP}<kbd>◉</kbd> camera${SEP}<kbd>地</kbd> map${SEP}<kbd>❚❚</kbd> pause`,
  },
  taxi: { kb: 'A taxi! <kbd>T</kbd> start taxi work — pick up fares, drop them off', pad: 'A taxi! <kbd>▶</kbd> start taxi work — pick up fares, drop them off', touch: 'A taxi! Tap the job line to start fare work' },
  van: { kb: '<kbd>T</kbd> start parcel deliveries with this vehicle', pad: '<kbd>▶</kbd> start parcel deliveries with this vehicle', touch: 'Tap the job line to start parcel deliveries' },
  heat: 'Red lanterns = police heat<span class="sep">·</span>get out of their sight to lose them',
  // round 3: weapons + the bigger jump (on foot)
  fight: {
    kb: `<kbd>J</kbd> attack${SEP}<kbd>Q</kbd> next weapon${SEP}hold <kbd>Space</kbd> to jump higher`,
    pad: `<kbd>Ⓧ</kbd> attack${SEP}<kbd>LT</kbd> next weapon${SEP}hold <kbd>Ⓐ</kbd> to jump higher`,
    touch: `<kbd>ATTACK 撃</kbd> attack${SEP}<kbd>WEAPON 武</kbd> next weapon${SEP}hold <kbd>JUMP</kbd> to jump higher`,
  },
};
const tipHTML = (id, dev) => { const t = TIPS[id]; return !t ? '' : typeof t === 'string' ? t : (t[dev] || t.kb); };

// ── device-aware key names (keyboard / gamepad / on-screen buttons) ──
const PAD_LBL = { F: 'Ⓨ', E: 'Ⓐ', Enter: 'Ⓐ', Space: 'Ⓐ', J: 'Ⓧ', T: '▶', H: 'L3', R: '▲', C: '◀', L: '▼', B: 'LB', N: 'RB', Shift: 'RB',
  M: 'Back', Tab: 'Back', V: 'R3', Esc: 'Start', Escape: 'Start', P: 'Start', K: 'Start', Q: 'Ⓑ', Backspace: 'Ⓑ' };
let coarseOnly = false, kbUsed = false;
/** v2.1: the device the player uses now: 'kb' | 'pad' | 'touch' (a phone counts as touch before its first tap). */
export function device() {
  const d = (G.input && G.input.device) || 'kb';
  return d === 'kb' && coarseOnly && !kbUsed ? 'touch' : d;
}
/** v2.1: the label for a key name ('F', 'E', 'Space', 'T' …) on the device in use: F → 'F' / 'Ⓨ' / '乗 ENTER'. */
export function keyLabel(k, dev = device()) {
  k = String(k == null ? '' : k).trim();
  if (G.modal && (k === 'Esc' || k === 'Escape')) return dev === 'pad' ? 'Ⓑ' : dev === 'touch' ? '戻る BACK' : k;
  if (!G.modal && (k === 'Q' || k === 'q') && !(G.player && G.player.inVehicle) && G.mode === 'play') return dev === 'pad' ? 'LT' : dev === 'touch' ? '武 WEAPON' : 'Q';
  if (dev === 'pad') return PAD_LBL[k] || PAD_LBL[k.toUpperCase()] || k;
  if (dev !== 'touch') return k;
  const car = !!(G.player && G.player.inVehicle), u = k.length === 1 ? k.toUpperCase() : k;
  if (u === 'F') return car ? '降 EXIT' : '乗 ENTER';
  if (u === 'E' || u === 'Enter') return car ? 'TAP' : '使 USE';
  if (u === 'Space') return car ? 'HAND' : 'JUMP';
  if (u === 'J') return 'ATTACK';
  if (u === 'N' || u === 'Shift') return 'BOOST';
  if (u === 'H' && car) return 'HORN';
  if (u === 'V') return '写';
  if (u === 'M' || u === 'Tab') return '地';
  if (u === 'Esc' || u === 'Escape' || u === 'P') return '❚❚';
  return 'TAP';
}
/** key name → KeyboardEvent.code ('F' → 'KeyF', 'Enter' → 'Enter', '3' → 'Digit3'); null if unknown. */
function codeOf(k) {
  k = String(k == null ? '' : k).trim();
  if (/^[A-Za-z]$/.test(k)) return 'Key' + k.toUpperCase();
  if (/^[0-9]$/.test(k)) return 'Digit' + k;
  const m = { Enter: 'Enter', Space: 'Space', Esc: 'Escape', Escape: 'Escape', Shift: 'ShiftLeft', Tab: 'Tab', Backspace: 'Backspace' };
  return m[k] || null;
}
/** v2.1: press a key for a moment, as if typed (what a tapped prompt does). */
export function tapKey(code) {
  const i = G.input; if (!i || !code) return;
  if (typeof i.tap === 'function') i.tap(code); else if (typeof i.press === 'function') i.press(code);
  G.emit('ui', { type: 'select' });
}
// toast lines from other modules that name keys: reworded for the device in use
const TOAST_KEYS = [
  [/Space = handbrake/g, { pad: 'Ⓐ = handbrake', touch: 'HAND = handbrake' }],
  [/E \/ Enter — /g, { pad: 'Ⓐ — ', touch: 'USE 使 — ' }],
  [/\(Esc\)/g, { pad: '(Start)', touch: '(❚❚)' }],
  [/Press T again/g, { pad: 'Press ▶ again', touch: 'Tap the job line again' }],
];
function devText(s) {
  const d = device(); if (d === 'kb' || !s) return s;
  s = String(s);
  for (const [re, r] of TOAST_KEYS) if (r[d]) s = s.replace(re, r[d]);
  return devKeys(s, d);
}
/** 'F — get in' / '… on the map (M)' / 'Press T' → the button name for the device in use (objective lines, toasts). */
function devKeys(s, d = device()) {
  if (d === 'kb' || !s) return s;
  return String(s).replace(/(^|[\s·(])([A-Z])( — )/g, (m, a, k, c) => a + keyLabel(k, d) + c)
    .replace(/\(([A-Z]|Esc|Tab)\)/g, (m, k) => '(' + keyLabel(k, d) + ')')
    .replace(/\b(Press|press|hold|Hold) ([A-Z])\b/g, (m, w, k) => w + ' ' + keyLabel(k, d));
}
// missions' plain-text hints ('T — start taxi work …', '… get in (F), then T for …') → kbd markup + the key to tap
function hintHTML(str) {
  let h = esc(str), code = null;
  const m = h.match(/^([A-Z]) — /);
  if (m) { code = codeOf(m[1]); h = `<kbd>${m[1]}</kbd> ` + h.slice(m[0].length); }
  h = h.replace(/\(([A-Z])\)/g, '<kbd>$1</kbd>').replace(/then ([A-Z]) /g, 'then <kbd>$1</kbd> ');
  return { h, code };
}
let tipsSeen = {}; const tipQ = []; let tipCur = null, tipT = 0;
function tip(id, delay = 0) {
  if (!TIPS[id] || tipsSeen[id] || tipQ.some(q => q.id === id) || (tipCur && tipCur.id === id)) return;
  tipQ.push({ id, delay });
}
const TIP_T = { foot: 12, car: 10, drive: 9, drive2: 7, fight: 9 };
const TIP_USED = { foot: 9, drive: 70, drive2: 1e9 };  // metres travelled after which the tip has done its job
let tipD = 0, tipPX = 0, tipPZ = 0, tipDev = '';
function tipUpdate(dt, blocked) {
  const p = G.player;
  if (p) { const d = Math.hypot(p.pos.x - tipPX, p.pos.z - tipPZ); if (d < 20) tipD += d; tipPX = p.pos.x; tipPZ = p.pos.z; }
  if (tipCur) {
    if (TIP_USED[tipCur.id] && tipD > TIP_USED[tipCur.id] && tipT > 0.6) tipT = 0.6;
    const dv = device(); if (dv !== tipDev) { tipDev = dv; htm(E.tip, tipHTML(tipCur.id, dv)); }
    on(E.tip, blocked, 'hold');
    if (!blocked) tipT -= dt;   // one line at a time: a prompt or hint holds the tip (and its clock)
    if (tipT <= 0) { tipCur = null; on(E.tip, false); tipT = -0.6; }
    return;
  }
  if (tipT < 0) { tipT += dt; return; }
  const q = tipQ[0]; if (!q || blocked) return;
  if (q.delay > 0) { q.delay -= dt; return; }
  tipQ.shift();
  if (tipsSeen[q.id]) return;
  tipsSeen[q.id] = true; store.set('tips', tipsSeen);
  tipCur = q; tipT = TIP_T[q.id] || 6; tipD = 0; tipDev = '';
  on(E.tip, true);
}

function onStart() {
  started = true;
  title.classList.add('gone');
  on(hud, true);
  shownMoney = moneyTarget = G.money;
  if (!introDone) {
    introDone = true;
    const p = G.player;
    if (!(p && p.inVehicle)) { tip('foot', 1.2); const o = call(missions, 'getObjective'); if (o && /your car/i.test(o.text || '')) tip('car', 0.5); }
  }
  if (!tipsSeen.fight && tipsSeen.foot) tip('fight', 4);   // players who saw the old foot line: one line about weapons + jump
  if (!tipsSeen.run && tipsSeen.foot) tip('run', 2.5);     // round 3.1: and one about the run toggle
}

// ───────────────────────── minimap ─────────────────────────
function cameraHeading() {
  const c = G.camera;
  if (c) {
    const e = c.matrixWorld.elements; // camera looks down its -Z
    const fx = -e[8], fz = -e[10];
    const l = Math.hypot(fx, fz);
    if (l > 0.05) { _dir.x = fx / l; _dir.z = fz / l; return; }
  }
  const p = G.player; if (p) { _dir.x = Math.sin(p.yaw); _dir.z = Math.cos(p.yaw); }
}
function unitPos(u) {
  if (!u) return null;
  if (typeof u.x === 'number' && typeof u.z === 'number') return u;
  if (u.pos) return u.pos;
  if (u.vehicle && u.vehicle.pos) return u.vehicle.pos;
  if (u.group && u.group.position) return u.group.position;
  return null;
}
function drawGlyph(g, x, y, ch, col, size, D = mmDpr) {
  g.fillStyle = 'rgba(6,8,14,.85)'; g.beginPath(); g.arc(x, y, size, 0, 7); g.fill();
  g.strokeStyle = col; g.lineWidth = 1.2 * D; g.stroke();
  g.fillStyle = col; g.font = `${Math.round(size * 1.15)}px ${F_JP}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, x, y + size * 0.06);
}
function drawDiamond(g, x, y, r, col) {
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1; g.stroke();
}
function drawPin(g, x, y, r, col, D) { // waypoint: a tall diamond on a stem
  g.strokeStyle = col; g.lineWidth = 1.5 * D; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - r * 1.6); g.stroke();
  g.shadowColor = col; g.shadowBlur = 8 * D; drawDiamond(g, x, y - r * 2.3, r, col); g.shadowBlur = 0;
  g.fillStyle = col; g.beginPath(); g.arc(x, y, 1.8 * D, 0, 7); g.fill();
}
// icon for a blip-source entry {x, z, type, label, glyph?, color?}; returns false for plain dots
function srcIcon(b) {
  const t = TYPE_ICON[b.type];
  _ico.g = b.glyph || (t && t.g) || ''; _ico.c = b.color || (t && t.c) || '#e9edf8';
  return _ico;
}
const _ico = { g: '', c: '' };
function eachSource(fnc) {
  const srcs = G.blipSources; if (!Array.isArray(srcs)) return;
  for (let i = 0; i < srcs.length; i++) {
    const f = srcs[i]; if (typeof f !== 'function') continue;
    let a; try { a = f(); } catch (e) { a = null; }
    if (!Array.isArray(a)) continue;
    for (let j = 0; j < a.length; j++) { const b = a[j]; if (b && typeof b.x === 'number' && typeof b.z === 'number') fnc(b); }
  }
}

// ───────────────────────── GPS route ─────────────────────────
/** Set the GPS waypoint (x == null clears it). Other modules may call it, e.g. to guide the player to a spot. */
export function setWaypoint(x, z) {
  if (x == null || !isFinite(x) || !isFinite(z)) waypoint = null;
  else { waypoint = waypoint || { x: 0, z: 0 }; waypoint.x = x; waypoint.z = z; }
  route.key = ''; route.ct = 9; route.t = 9;
  if (E.wpClr) on(E.wpClr, !!waypoint);
  G.emit('ui', { type: 'select' });
  G.emit('waypoint', waypoint ? { x: waypoint.x, z: waypoint.z } : null);
  updateRoute(0);
}
export function clearWaypoint() { if (waypoint) setWaypoint(null); }
/** {x, z} or null */
export function getWaypoint() { return waypoint; }
/** The active GPS route {pts: [{x, z}…] (road-centre points), dist (m), label, col} or null. Read-only. */
export function getRoute() { return route.pts ? route : null; }

const PRIO = { target: 5, dropoff: 4, pickup: 4 };
function blipPrio(b) {
  const p = PRIO[b.kind]; if (p) return p;
  if (b.kind === 'race') return b.label === 'Checkpoint' ? 3 : 0;
  if (b.kind === 'courier') return /^Kei truck/.test(b.label || '') ? 0 : 2;
  if (b.kind === 'mission') return G.sandbox ? 0 : 1;
  return 0;
}
function setTgt(x, z, col, label, key) { _tgt.x = x; _tgt.z = z; _tgt.col = col; _tgt.label = label; _tgt.key = key; return _tgt; }
let _srcT = null;
function srcTarget(b) { if (!_srcT && b.type === 'target') _srcT = b; }
function pickTarget() {
  const p = G.player; if (!p) return null;
  if (waypoint) return setTgt(waypoint.x, waypoint.z, WP_COL, 'Waypoint', 'wp');
  _srcT = null; eachSource(srcTarget);
  if (_srcT) return setTgt(_srcT.x, _srcT.z, _srcT.color || '#ff4a3a', _srcT.label || 'Target', 'src:' + (_srcT.label || ''));
  const bl = call(missions, 'getBlips');
  if (!Array.isArray(bl)) return null;
  let best = null, bp = 0, bd = 1e18;
  for (const b of bl) {
    if (!b || typeof b.x !== 'number') continue;
    const pr = blipPrio(b); if (!pr) continue;
    const d = (b.x - p.pos.x) ** 2 + (b.z - p.pos.z) ** 2;
    if (pr > bp || (pr === bp && d < bd)) { best = b; bp = pr; bd = d; }
  }
  if (!best) return null;
  return setTgt(best.x, best.z, best.color || KIND_COL[best.kind] || '#ff4fa8', best.label || '', best.kind + ':' + (best.label || ''));
}
function updateRoute(rdt) {
  const p = G.player;
  route.t += rdt; route.ct = (route.ct || 0) + rdt;
  if (!p || G.mode === 'title') return;
  // arrival at the waypoint: within 15 m of it, or of the road point nearest to it
  if (waypoint) {
    let d = Math.hypot(p.pos.x - waypoint.x, p.pos.z - waypoint.z);
    const pts = route.key === 'wp' && route.pts;
    if (pts && pts.length >= 3) { const q = pts[pts.length - 2]; d = Math.min(d, Math.hypot(p.pos.x - q.x, p.pos.z - q.z)); }
    if (d < 15) { waypoint = null; route.key = ''; route.ct = 9; route.t = 9; if (E.wpClr) on(E.wpClr, false); G.emit('waypoint', null); toast('到着 · Arrived', 'Waypoint reached.', 2200); }
  }
  if (route.ct < 0.25) return;
  route.ct = 0;
  const t = pickTarget();
  if (!t) { route.pts = null; route.key = ''; return; }
  const moved = Math.hypot(p.pos.x - route.px, p.pos.z - route.pz), tm = Math.hypot(t.x - route.tx, t.z - route.tz);
  if (route.pts && t.key === route.key && tm < 10 && (moved < 12 || route.t < 0.5)) return;
  if (route.pts && t.key === route.key && route.t < 0.5) return; // at most twice a second
  let pts = null;
  try { pts = typeof layout.roadRoute === 'function' ? layout.roadRoute(p.pos.x, p.pos.z, t.x, t.z) : null; } catch (e) { pts = null; }
  route.t = 0;
  route.pts = pts && pts.length >= 2 ? pts : null;
  route.dist = route.pts ? pts.dist || 0 : 0;
  route.px = p.pos.x; route.pz = p.pos.z; route.tx = t.x; route.tz = t.z;
  route.key = t.key; route.col = t.col || '#ffc46b'; route.label = t.label || '';
}
function fmtDist(m) { return m >= 995 ? (m / 1000).toFixed(1) + ' km' : (Math.max(10, Math.round(m / 10) * 10)) + ' m'; }

// minimap transform (module-level: no closures per frame)
const MT = { C: 100, cs: 1, sn: 0, k: 1, px: 0, pz: 0 };
const mmX = (x, z) => MT.C + ((x - MT.px) * MT.cs - (z - MT.pz) * MT.sn) * MT.k;
const mmY = (x, z) => MT.C + ((x - MT.px) * MT.sn + (z - MT.pz) * MT.cs) * MT.k;
const bmX = (x) => mx(x) * BM.k, bmY = (z) => my(z) * BM.k;
const BM = { k: 1 };
// stroke the route: dark casing, coloured line, flowing dashes towards the target
function strokeRoute(g, big, sx, sy, w, D) {
  const pts = route.pts; if (!pts) return;
  g.beginPath(); g.moveTo(sx, sy);
  for (let i = 1; i < pts.length; i++) {
    const q = pts[i];
    if (big) g.lineTo(bmX(q.x), bmY(q.z)); else g.lineTo(mmX(q.x, q.z), mmY(q.x, q.z));
  }
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.strokeStyle = 'rgba(3,4,8,.8)'; g.lineWidth = w + 3 * D; g.stroke();
  g.strokeStyle = route.col; g.globalAlpha = 0.9; g.lineWidth = w; g.shadowColor = route.col; g.shadowBlur = 6 * D; g.stroke();
  g.shadowBlur = 0; g.globalAlpha = 1;
  g.setLineDash([2 * D, 9 * D]); g.lineDashOffset = -((G.time || 0) * 22 * D) % (11 * D);
  g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = Math.max(1, w * 0.45); g.stroke();
  g.setLineDash([]); g.lineDashOffset = 0;
}

// ───────────────────────── minimap ─────────────────────────
function drawMinimap(dt) {
  const g = mmCtx, p = G.player; if (!g || !mapCanvas) return;
  const D = mmDpr, S = mmCtx.canvas.width, C = S / 2, Rr = C - 6 * D, gs = mmCss >= 180 ? 1 : 0.9;
  const px = p ? p.pos.x : 0, pz = p ? p.pos.z : 0;
  const v = p && p.inVehicle;
  const spd = v ? Math.abs(v.speed || 0) : (p ? Math.abs(p.speed || 0) : 0);
  // zoom out with speed: ~95 m radius standing, ~240 m at 200 km/h so the next junction shows
  mmZoom = damp(mmZoom, lerp(1.0, 0.38, clamp((spd - 4) / 52, 0, 1)), 1.4, dt || 0.016);
  cameraHeading();
  // heading eased (camera shake and orbit jitter would make the map twitch at speed)
  const th0 = -Math.PI / 2 - Math.atan2(_dir.z, _dir.x);
  mmHead = mmHeadOk ? dampAngle(mmHead, th0, 9, dt || 0.016) : th0; mmHeadOk = true;
  const th = mmHead;
  const cs = Math.cos(th), sn = Math.sin(th), k = mmZoom * D * (mmCss / 200);
  MT.C = C; MT.cs = cs; MT.sn = sn; MT.k = k; MT.px = px; MT.pz = pz;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, S, S);
  g.save();
  g.beginPath(); g.arc(C, C, Rr, 0, 7); g.clip();
  g.fillStyle = '#07080d'; g.fillRect(0, 0, S, S);
  g.save();
  g.translate(C, C); g.rotate(th); g.scale(k / MAP.s, k / MAP.s); g.translate(-mx(px), -my(pz));
  g.globalAlpha = 0.92; g.drawImage(mapCanvas, 0, 0); g.globalAlpha = 1;
  g.restore();
  // GPS route (under the icons)
  if (route.pts) strokeRoute(g, false, C, C, 3.2 * D, D);
  g.restore();
  // vignette inside the ring
  const vg = g.createRadialGradient(C, C, Rr * 0.55, C, C, Rr);
  vg.addColorStop(0, 'rgba(5,6,10,0)'); vg.addColorStop(1, 'rgba(5,6,10,.7)');
  g.fillStyle = vg; g.beginPath(); g.arc(C, C, Rr, 0, 7); g.fill();
  const lim = Rr - 9 * D, lim2 = lim * lim;
  // POIs (upright glyphs)
  for (const key in POI_ICON) {
    const q = POI[key]; if (!q) continue;
    const x = mmX(q.x, q.z), y = mmY(q.x, q.z);
    if ((x - C) ** 2 + (y - C) ** 2 < lim2) drawGlyph(g, x, y, POI_ICON[key].g, POI_ICON[key].c, 6.5 * D * gs);
  }
  for (const lot of PARKING) {
    const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2, x = mmX(cx, cz), y = mmY(cx, cz);
    if ((x - C) ** 2 + (y - C) ** 2 >= lim2) continue;
    g.fillStyle = 'rgba(30,60,140,.9)'; g.fillRect(x - 5 * D, y - 5 * D, 10 * D, 10 * D);
    g.fillStyle = '#e8eeff'; g.font = `bold ${8 * D}px ${F_LAT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('P', x, y + 0.5 * D);
  }
  // walk-in rooms at their doors
  const rooms = ROOMS_();
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]; if (!r || r.upper) continue;
    const ic = roomIcon(r.kind); if (ic.tower) continue;           // the tower rooms: the tower icon stands for them
    const dx = r.door ? r.door.x : r.cx, dz = r.door ? r.door.z : r.cz; if (!isFinite(dx) || !isFinite(dz)) continue;
    const x = mmX(dx, dz), y = mmY(dx, dz);
    if ((x - C) ** 2 + (y - C) ** 2 < lim2) drawGlyph(g, x, y, ic.g, ic.c, 6 * D * gs);
  }
  // Tokyo Tower: always shown — at the rim (smaller, dimmer) when it is out of range, so it works as a compass mark
  if (TW.ok) {
    let x = mmX(TW.x, TW.z), y = mmY(TW.x, TW.z);
    const d = Math.hypot(x - C, y - C), edge = d > lim;
    if (edge) { x = C + (x - C) / d * lim; y = C + (y - C) / d * lim; g.globalAlpha = 0.75; }
    drawTowerIcon(g, x, y, (edge ? 6.5 : 8.5) * D * gs, D);
    if (!edge && mmCss >= 150 && y < C + lim * 0.55) {
      g.fillStyle = '#ffb27a'; g.font = `${Math.round(9 * D)}px ${F_JP}`; g.textAlign = 'center'; g.textBaseline = 'top';
      g.fillText(TW.jp, x, y + 10 * D * gs);
    }
    g.globalAlpha = 1;
  }
  // blip sources (activities, venues …)
  mmLim = lim; eachSource(mmSource);
  // speed cameras (radar from the electronics shop): pinned to the rim within 400 m, a ring when close
  if (p && p.radar) drawRadar(g, C, lim, D);
  // police scanner (electronics shop): every police car and bike in range, chasing or not
  if (p && p.scanner) drawScanner(g, C, lim, D, k);
  // police
  const units = call(police, 'getUnits');
  if (Array.isArray(units)) {
    const ph = (G.time * 4) % 2 < 1;
    for (const u of units) {
      const q = unitPos(u); if (!q) continue;
      let x = mmX(q.x, q.z), y = mmY(q.x, q.z);
      const d = Math.hypot(x - C, y - C); if (d > lim) { x = C + (x - C) / d * lim; y = C + (y - C) / d * lim; }
      g.fillStyle = ph ? '#ff3b3b' : '#4a7bff';
      g.beginPath(); g.arc(x, y, 3.6 * D, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1; g.stroke();
    }
  }
  // police search area while evading
  const sa = call(police, 'getSearchArea');
  if (sa && sa.r > 0) {
    const x = mmX(sa.x, sa.z), y = mmY(sa.x, sa.z), r = sa.r * k;
    g.save(); g.beginPath(); g.arc(C, C, Rr, 0, 7); g.clip();
    g.fillStyle = 'rgba(255,60,60,.13)'; g.strokeStyle = (G.time * 2) % 2 < 1 ? 'rgba(255,90,90,.75)' : 'rgba(110,140,255,.75)';
    g.lineWidth = 1.5 * D; g.setLineDash([5 * D, 4 * D]);
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); g.setLineDash([]); g.restore();
  }
  // mission blips (clamped to the rim)
  const blips = call(missions, 'getBlips');
  if (Array.isArray(blips)) {
    for (const b of blips) {
      if (!b || typeof b.x !== 'number' || b.kind === 'cat') continue;
      let x = mmX(b.x, b.z), y = mmY(b.x, b.z);
      const d = Math.hypot(x - C, y - C), edge = d > lim;
      if (edge) { x = C + (x - C) / d * lim; y = C + (y - C) / d * lim; }
      const col = b.color || KIND_COL[b.kind] || '#ff4fa8';
      const pulse = 1 + Math.sin(G.time * 5) * 0.12;
      if (!edge) { g.strokeStyle = col; g.globalAlpha = 0.35; g.lineWidth = 1.2 * D; g.beginPath(); g.arc(x, y, 9 * D * pulse, 0, 7); g.stroke(); g.globalAlpha = 1; }
      drawDiamond(g, x, y, (edge ? 4.5 : 5.5) * D, col);
    }
  }
  // waypoint (clamped to the rim)
  if (waypoint) {
    let x = mmX(waypoint.x, waypoint.z), y = mmY(waypoint.x, waypoint.z);
    const d = Math.hypot(x - C, y - C);
    if (d > lim) { x = C + (x - C) / d * lim; y = C + (y - C) / d * lim; g.shadowColor = WP_COL; g.shadowBlur = 6 * D; drawDiamond(g, x, y, 5 * D, WP_COL); g.shadowBlur = 0; }
    else drawPin(g, x, y, 4.5 * D, WP_COL, D);
  }
  // player arrow
  const yaw = v ? v.yaw : (p ? p.yaw : 0);
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const ax = fx * cs - fz * sn, ay = fx * sn + fz * cs;
  const lx = -ay, ly = ax, A = 7.5 * D;
  g.fillStyle = '#62f0ff'; g.shadowColor = '#62f0ff'; g.shadowBlur = 8 * D;
  g.beginPath();
  g.moveTo(C + ax * A, C + ay * A);
  g.lineTo(C - ax * A * 0.7 + lx * A * 0.62, C - ay * A * 0.7 + ly * A * 0.62);
  g.lineTo(C - ax * A * 0.3, C - ay * A * 0.3);
  g.lineTo(C - ax * A * 0.7 - lx * A * 0.62, C - ay * A * 0.7 - ly * A * 0.62);
  g.closePath(); g.fill(); g.shadowBlur = 0;
  // ring + north tick
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1 * D; g.beginPath(); g.arc(C, C, Rr, 0, 7); g.stroke();
  g.strokeStyle = 'rgba(98,240,255,.55)'; g.lineWidth = 1.2 * D; g.beginPath(); g.arc(C, C, Rr + 3 * D, -2.2, -0.94); g.stroke();
  const nx = sn, ny = -cs; // world north (0,-1) rotated
  g.strokeStyle = '#ff4fa8'; g.lineWidth = 2 * D;
  g.beginPath(); g.moveTo(C + nx * (Rr - 6 * D), C + ny * (Rr - 6 * D)); g.lineTo(C + nx * (Rr + 4 * D), C + ny * (Rr + 4 * D)); g.stroke();
  g.fillStyle = 'rgba(6,8,14,.9)'; g.beginPath(); g.arc(C + nx * (Rr - 13 * D), C + ny * (Rr - 13 * D), 7 * D, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.font = `${10 * D}px ${F_JP}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('北', C + nx * (Rr - 13 * D), C + ny * (Rr - 13 * D) + 0.5 * D);
}
let mmLim = 80;
function mmSource(b) {
  const g = mmCtx, D = mmDpr, C = MT.C;
  let x = mmX(b.x, b.z), y = mmY(b.x, b.z);
  const d = Math.hypot(x - C, y - C);
  const ic = srcIcon(b);
  if (b.type === 'target') { // clamp to the rim like mission targets
    if (d > mmLim) { x = C + (x - C) / d * mmLim; y = C + (y - C) / d * mmLim; }
    drawDiamond(g, x, y, 5.5 * D, ic.c); return;
  }
  if (d > mmLim) return;
  if (ic.g) drawGlyph(g, x, y, ic.g, ic.c, 6.2 * D * (mmCss >= 180 ? 1 : 0.9));
  else { g.fillStyle = ic.c; g.beginPath(); g.arc(x, y, 3 * D, 0, 7); g.fill(); g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1; g.stroke(); }
}

function drawRadar(g, C, lim, D) {
  const T = activities && activities.TRAPS; if (!Array.isArray(T)) return;
  const p = G.player, px = p.pos.x, pz = p.pos.z, ph = (G.time || 0) * 3;
  for (let i = 0; i < T.length; i++) {
    const t = T[i]; if (!t || !isFinite(t.px)) continue;
    const dm = Math.hypot(t.px - px, t.pz - pz); if (dm > 400) continue;
    let x = mmX(t.px, t.pz), y = mmY(t.px, t.pz);
    const d = Math.hypot(x - C, y - C), edge = d > lim;
    if (edge) { x = C + (x - C) / d * lim; y = C + (y - C) / d * lim; }
    else if (dm < 150) { g.strokeStyle = '#ffd84a'; g.globalAlpha = 0.25 + 0.25 * Math.sin(ph); g.lineWidth = 1.2 * D; g.beginPath(); g.arc(x, y, 11 * D, 0, 7); g.stroke(); g.globalAlpha = 1; }
    // a small camera: body + lens
    g.fillStyle = 'rgba(6,8,14,.88)'; g.beginPath(); g.arc(x, y, 6 * D, 0, 7); g.fill();
    g.strokeStyle = '#ffd84a'; g.lineWidth = 1.1 * D; g.stroke();
    g.strokeRect(x - 3.4 * D, y - 2.2 * D, 6.8 * D, 4.4 * D); g.beginPath(); g.arc(x, y, 1.3 * D, 0, 7); g.stroke();
  }
}
function drawScanner(g, C, lim, D, k) {
  const vs = G.vehicles; if (!Array.isArray(vs)) return;
  g.fillStyle = 'rgba(120,160,255,.9)'; g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1;
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i]; if (!v || v.removed || !v.pos || (v.type !== 'police' && v.type !== 'pbike')) continue;
    const x = mmX(v.pos.x, v.pos.z), y = mmY(v.pos.x, v.pos.z);
    if ((x - C) ** 2 + (y - C) ** 2 > lim * lim) continue;
    g.fillRect(x - 2.6 * D, y - 2.6 * D, 5.2 * D, 5.2 * D); g.strokeRect(x - 2.6 * D, y - 2.6 * D, 5.2 * D, 5.2 * D);
  }
  g.fillStyle = 'rgba(150,180,255,.75)'; g.font = `${Math.round(8 * D)}px ${F_LAT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('SCANNER', C, C + lim * 0.62);
}

// ───────────────────────── full map ─────────────────────────
function drawBigMap() {
  const cv = bigCtx.canvas;
  const D = Math.min(2, devicePixelRatio || 1);
  const legW = clamp(innerWidth * 0.26, 170, 340) + (innerHeight > 560 ? 56 : 0) + Math.min(28, innerWidth * 0.024) + 24;
  const cssH = Math.max(160, Math.min(innerHeight * 0.92, (innerWidth - legW) * (mapCanvas.height / mapCanvas.width)));
  const cssW = cssH * mapCanvas.width / mapCanvas.height;
  if (cv._w !== Math.round(cssW) || cv._d !== D) {
    cv._w = Math.round(cssW); cv._d = D; cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
    cv.width = Math.round(cssW * D); cv.height = Math.round(cssH * D);
  }
  const g = bigCtx, k = cv.width / mapCanvas.width; // canvas px per map px
  BM.k = k;
  const X = bmX, Y = bmY, U = k * MAP.s; // U = canvas px per metre
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(mapCanvas, 0, 0, cv.width, cv.height);
  // districts
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const id in DIST_C) {
    const d = DIST_C[id], dd = DISTRICTS[id]; if (!dd) continue;
    g.fillStyle = 'rgba(255,255,255,.17)'; g.font = `600 ${Math.round(Math.max(18, 30 * cssH / 660) * D)}px ${F_MIN}`; g.fillText(dd.jp, X(d.x), Y(d.z) - 10 * D);
    g.fillStyle = 'rgba(98,240,255,.5)'; g.font = `${Math.round(10 * D)}px ${F_LAT}`; g.fillText(dd.name.toUpperCase().split('').join(' '), X(d.x), Y(d.z) + 14 * D);
  }
  // GPS route
  const p = G.player;
  if (route.pts && p) strokeRoute(g, true, X(p.pos.x), Y(p.pos.z), 3.6 * D, D);
  // road names (jp + romaji)
  g.font = `${Math.round(10 * D)}px ${F_JP}`;
  const label = (s, x, y, rot) => {
    g.save(); g.translate(x, y); g.rotate(rot);
    const w = g.measureText(s).width + 8 * D;
    g.fillStyle = 'rgba(8,10,16,.78)'; g.fillRect(-w / 2, -7 * D, w, 14 * D);
    g.fillStyle = '#e9edf8'; g.fillText(s, 0, 0.5 * D); g.restore();
  };
  XROADS.forEach((rd, i) => label(rd.jp + '  ' + rd.name, X(rd.c), Y(i % 2 ? -120 : 120), -Math.PI / 2));
  ZROADS.forEach((rd, i) => label(rd.jp + '  ' + rd.name, X(i % 2 ? -130 : 130), Y(rd.c), 0));
  // POIs
  for (const key in POI_ICON) { const q = POI[key]; if (q) drawGlyph(g, X(q.x), Y(q.z), POI_ICON[key].g, POI_ICON[key].c, 8 * D, D); }
  for (const lot of PARKING) {
    const x = X((lot.x0 + lot.x1) / 2), y = Y((lot.z0 + lot.z1) / 2);
    g.fillStyle = 'rgba(30,60,140,.95)'; g.fillRect(x - 6 * D, y - 6 * D, 12 * D, 12 * D);
    g.fillStyle = '#e8eeff'; g.font = `bold ${9 * D}px ${F_LAT}`; g.fillText('P', x, y + 0.5 * D);
  }
  // walk-in rooms
  for (const r of ROOMS_()) {
    if (!r || r.upper) continue;
    const ic = roomIcon(r.kind); if (ic.tower) continue;
    const dx = r.door ? r.door.x : r.cx, dz = r.door ? r.door.z : r.cz; if (!isFinite(dx) || !isFinite(dz)) continue;
    drawGlyph(g, X(dx), Y(dz), ic.g, ic.c, 8 * D, D);
  }
  // Tokyo Tower: icon + name
  if (TW.ok) {
    const x = X(TW.x), y = Y(TW.z);
    drawTowerIcon(g, x, y, 12 * D, D);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `600 ${Math.round(12 * D)}px ${F_JP}`; g.fillStyle = 'rgba(8,10,16,.78)';
    const w = Math.max(g.measureText(TW.jp).width, 70 * D) + 12 * D; g.fillRect(x - w / 2, y + 15 * D, w, 28 * D);
    g.fillStyle = '#ffb27a'; g.fillText(TW.jp, x, y + 23 * D);
    g.font = `${Math.round(9 * D)}px ${F_LAT}`; g.fillStyle = 'rgba(255,210,180,.8)'; g.fillText('T O K Y O   T O W E R', x, y + 36 * D);
  }
  // blip sources
  bigD = D; eachSource(bigSource);
  const pl = G.player;
  if (pl && pl.radar && activities && Array.isArray(activities.TRAPS)) {
    for (const t of activities.TRAPS) {
      if (!t || !isFinite(t.px)) continue;
      const x = X(t.px), y = Y(t.pz);
      g.strokeStyle = 'rgba(255,216,74,.55)'; g.lineWidth = 1.2 * D; g.beginPath(); g.arc(x, y, 13 * D, 0, 7); g.stroke();
    }
  }
  if (pl && pl.scanner && Array.isArray(G.vehicles)) {
    g.fillStyle = 'rgba(120,160,255,.95)';
    for (const v of G.vehicles) if (v && !v.removed && v.pos && (v.type === 'police' || v.type === 'pbike')) g.fillRect(X(v.pos.x) - 3.5 * D, Y(v.pos.z) - 3.5 * D, 7 * D, 7 * D);
  }
  g.fillStyle = 'rgba(220,226,245,.75)'; g.font = `${Math.round(11 * D)}px ${F_JP}`; g.textAlign = 'center';
  g.fillText('灯町駅 · 高架線  ELEVATED LINE', X(0), Y(RAIL.z) - 12 * D);
  g.fillStyle = 'rgba(140,200,255,.6)'; g.fillText('運河  CANAL', X(0), Y(285));
  // police search area, police, blips, player
  const sa = call(police, 'getSearchArea');
  if (sa && sa.r > 0) {
    g.fillStyle = 'rgba(255,60,60,.14)'; g.strokeStyle = 'rgba(255,100,100,.8)'; g.lineWidth = 1.5 * D; g.setLineDash([6 * D, 5 * D]);
    g.beginPath(); g.arc(X(sa.x), Y(sa.z), sa.r * U, 0, 7); g.fill(); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(255,140,140,.9)'; g.font = `${Math.round(11 * D)}px ${F_JP}`; g.fillText('捜索中 · SEARCH AREA', X(sa.x), Y(sa.z) - sa.r * U - 10 * D);
  }
  const units = call(police, 'getUnits');
  if (Array.isArray(units)) for (const u of units) { const q = unitPos(u); if (!q) continue; g.fillStyle = (G.time * 4) % 2 < 1 ? '#ff3b3b' : '#4a7bff'; g.beginPath(); g.arc(X(q.x), Y(q.z), 4 * D, 0, 7); g.fill(); }
  const blips = call(missions, 'getBlips');
  if (Array.isArray(blips)) for (const b of blips) {
    if (!b || typeof b.x !== 'number') continue;
    if (b.kind === 'cat') {
      g.fillStyle = '#ffcf5a'; g.shadowColor = '#ffb640'; g.shadowBlur = 8 * D;
      g.beginPath(); g.arc(X(b.x), Y(b.z), 3.6 * D, 0, 7); g.fill(); g.shadowBlur = 0;
      g.font = `${Math.round(10 * D)}px ${F_JP}`; g.fillText('猫', X(b.x), Y(b.z) - 10 * D);
      continue;
    }
    const col = b.color || KIND_COL[b.kind] || '#ff4fa8';
    drawDiamond(g, X(b.x), Y(b.z), 7 * D, col);
    if (b.label) { g.fillStyle = col; g.font = `${Math.round(11 * D)}px ${F_JP}`; g.fillText(b.label, X(b.x), Y(b.z) - 15 * D); }
  }
  if (waypoint) {
    const x = X(waypoint.x), y = Y(waypoint.z);
    drawPin(g, x, y, 7 * D, WP_COL, D);
    g.fillStyle = WP_COL; g.font = `${Math.round(11 * D)}px ${F_LAT}`; g.textAlign = 'center';
    g.fillText(route.key === 'wp' && route.pts ? 'WAYPOINT · ' + fmtDist(route.dist) : 'WAYPOINT', x, y - 30 * D);
  }
  if (mapCur.on) {
    const x = X(mapCur.x), y = Y(mapCur.z), r = 11 * D;
    g.strokeStyle = WP_COL; g.lineWidth = 1.5 * D; g.shadowColor = WP_COL; g.shadowBlur = 6 * D;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.moveTo(x - r * 1.8, y); g.lineTo(x - r * 0.5, y); g.moveTo(x + r * 0.5, y); g.lineTo(x + r * 1.8, y);
    g.moveTo(x, y - r * 1.8); g.lineTo(x, y - r * 0.5); g.moveTo(x, y + r * 0.5); g.lineTo(x, y + r * 1.8); g.stroke(); g.shadowBlur = 0;
  }
  if (p) {
    const v = p.inVehicle, yaw = v ? v.yaw : p.yaw, x = X(p.pos.x), y = Y(p.pos.z), A = 10 * D;
    const ax = Math.sin(yaw), ay = Math.cos(yaw), lx = -ay, ly = ax;
    g.strokeStyle = 'rgba(98,240,255,.5)'; g.lineWidth = 1.2 * D; g.beginPath(); g.arc(x, y, (14 + 3 * Math.sin(G.time * 4)) * D, 0, 7); g.stroke();
    g.fillStyle = '#62f0ff'; g.shadowColor = '#62f0ff'; g.shadowBlur = 12 * D;
    g.beginPath(); g.moveTo(x + ax * A, y + ay * A);
    g.lineTo(x - ax * A * 0.7 + lx * A * 0.62, y - ay * A * 0.7 + ly * A * 0.62);
    g.lineTo(x - ax * A * 0.3, y - ay * A * 0.3);
    g.lineTo(x - ax * A * 0.7 - lx * A * 0.62, y - ay * A * 0.7 - ly * A * 0.62);
    g.closePath(); g.fill(); g.shadowBlur = 0;
  }
}
let bigD = 1;
function bigSource(b) {
  const g = bigCtx, D = bigD, x = bmX(b.x), y = bmY(b.z), ic = srcIcon(b);
  if (b.type === 'target') {
    drawDiamond(g, x, y, 7 * D, ic.c);
    if (b.label) { g.fillStyle = ic.c; g.font = `${Math.round(11 * D)}px ${F_JP}`; g.textAlign = 'center'; g.fillText(b.label, x, y - 15 * D); }
  } else if (ic.g) drawGlyph(g, x, y, ic.g, ic.c, 8 * D, D);
  else { g.fillStyle = ic.c; g.beginPath(); g.arc(x, y, 3.5 * D, 0, 7); g.fill(); }
}
function mapTap(cx, cy) {
  if (!mapOpen || !bigCtx) return;
  const r = bigCtx.canvas.getBoundingClientRect(); if (!r.width || !r.height) return;
  const x = MAP.x0 + (cx - r.left) / r.width * (MAP.x1 - MAP.x0), z = MAP.z0 + (cy - r.top) / r.height * (MAP.z1 - MAP.z0);
  mapCur.on = false;
  mapSet(x, z, 20 * (MAP.x1 - MAP.x0) / r.width);
}
// gamepad cursor on the full map (world metres)
const mapCur = { x: 0, z: 0, on: false };
function mapSet(x, z, tol) {
  if (waypoint && Math.hypot(x - waypoint.x, z - waypoint.z) < tol) setWaypoint(null);
  else if (x > BOUND.x0 - 12 && x < BOUND.x1 + 12 && z > BOUND.z0 - 12 && z < BOUND.z1 + 12) setWaypoint(x, z);
  else G.emit('ui', { type: 'deny' });
  bigT = 0.2; drawBigMap();
}
/** Open / close the full map. */
export function setMap(open) {
  open = !!open;
  if (open && (G.modal || G.mode !== 'play')) return;
  if (open === mapOpen) return;
  mapOpen = open; on(mapEl, open);
  document.body.classList.toggle('yk-mapon', open);   // touch.js hides its overlay while the map is up
  G.emit('ui', { type: open ? 'open' : 'close' });
  if (open) {
    try { G.input && G.input.unlock && G.input.unlock(); } catch (_) { /* */ }
    const p = G.player; mapCur.on = false; mapCur.x = p ? p.pos.x : 0; mapCur.z = p ? p.pos.z : 0;
    bigT = 0; drawBigMap();
  }
}

// ───────────────────────── init ─────────────────────────
export function init() {
  if (!G.ui) return;
  root = G.ui;
  loadFonts();
  const st = el('style'); st.textContent = CSS; document.head.appendChild(st);
  for (const b of BLOCKS) { const d = DIST_C[b.district] || (DIST_C[b.district] = { x: 0, z: 0, n: 0 }); d.x += b.cx; d.z += b.cz; d.n++; }
  for (const id in DIST_C) { DIST_C[id].x /= DIST_C[id].n; DIST_C[id].z /= DIST_C[id].n; }
  MAP.s = G.quality && G.quality.level === 'low' ? 2 : 3; // 3 px/m keeps the full map crisp on big screens
  mapCanvas = buildMap();
  buildHUD();
  buildMapOverlay();
  buildTitle();
  buildPause();
  fpsEl = el('div', 'yk-fps', root);

  // restore preferences (quality only if the player picked one before; env chooses a default otherwise)
  const q = store.get('quality', null);
  if (q && q !== G.quality.level && ['low', 'medium', 'high'].includes(q)) setQuality(q);
  syncQuality();
  call(audio, 'setVolume', store.get('volume', 0.8));
  shownMoney = moneyTarget = G.money;
  tipsSeen = store.get('tips', {}) || {};

  G.on('start', onStart);
  G.on('pause', p => { on(pauseEl, !!p); if (p) { syncQuality(); setMap(false); } });
  G.on('toast', d => { if (d) toast(d.text, d.sub, d.ms); });
  G.on('cash', d => { if (d) { moneyTarget = d.total != null ? d.total : G.money; cashPop(d); } });
  G.on('heat', d => {
    if (!d) return;
    setHeat(d.level, d.prev);
    if (d.level > 0 && G.mode === 'play') tip('heat', 0.5);
    if (d.reason && d.reason !== 'clear' && d.level > (d.prev || 0)) { txt(E.heatWhy, d.reason); on(E.heatWhy, true); heatWhyT = 2.8; }
    if (d.level === 0 && (d.prev || 0) > 0 && d.reason === 'evaded') toast('振り切った · Lost them.', 'The lanterns go dark.', 2600);
  });
  G.on('mission', missionEvent);
  G.on('dialog', d => {
    if (!d || !d.lines) return;
    const lines = Array.isArray(d.lines) ? d.lines : [String(d.lines)];
    const now = performance.now();
    for (const l of lines) subQ.push({ speaker: d.speaker || '', line: l, at: now });
    if (subQ.length > 12) subQ.splice(0, subQ.length - 12);
  });
  G.on('enterVehicle', d => {
    const v = d && d.vehicle; if (!v) return;
    if (G.mode !== 'title') {
      tipsSeen.car = true; tipQ.splice(0, tipQ.length, ...tipQ.filter(q => q.id !== 'car' && q.id !== 'foot'));
      if (tipCur && (tipCur.id === 'car' || tipCur.id === 'foot')) tipT = Math.min(tipT, 0.01);
      tip('drive', 0.6); tip('drive2', 0.3);
      if (v.type === 'taxi') tip('taxi', 0.3); else if (v.type === 'van' || v.type === 'keitruck') tip('van', 0.3);
    }
    const s = v.spec || {};
    htm(E.vName, `<span class="jp">${esc(s.jp || '')}</span>${esc(s.name || v.type || '')}`);
    on(E.vName, true); vehNameT = 4;
  });
  G.on('radio', d => {
    if (!d) return;
    txt(E.vRadio, d.index ? '◦ ' + (d.name || 'Radio') : 'Radio off');
    on(E.vRadio, true); radioT = 3.2;
  });
  G.on('busted', d => overlay('busted', d));
  G.on('wasted', d => overlay('wasted', d));
  G.on('ending', () => { on(E.end, true); endT = 11; });
  G.on('newgame', () => { on(E.end, false); endT = 0; });
  G.on('respawn', clearOverlay);
  G.on('room', d => {
    const r = d && d.room; if (!r || G.mode === 'title') return;
    const ic = roomIcon(r.kind);
    const jp = r.jp || ic.jp || ic.g || '';
    txt(E.distK, jp); on(E.distK, jp.length > 5, 'long');
    txt(E.distR, r.name || (ic ? ic.n : r.kind || ''));
    on(E.dist, true); districtT = 3.6;
  });
  G.on('newgame', () => setWaypoint(null));
  // round 3: combat feedback (combat.js 'hit', peds.js 'pedhit' / 'peddown' / 'peddead' / 'crime')
  G.on('hit', onHitEv);
  G.on('attack', () => { fightT = 6; wShowT = Math.max(wShowT, 4); });
  G.on('pedhit', onPedHit);
  G.on('peddown', d => pedWord(d, ST_DOWN, false));
  G.on('peddead', d => pedWord(d, ST_DEAD, true));
  G.on('crime', onCrime);
  G.on('respawn', () => { hurtT = 0; fightT = 0; for (const t of TAGS) { t.t = 0; t.ped = null; on(t.el, false); } });

  // touch: tapping a prompt line (or anything with data-key / .yk-tapkey / .ya-prompt) presses its key
  root.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !document.body.classList.contains('touch')) return;
    const t = e.target && e.target.closest ? e.target.closest('[data-key],.yk-tapkey,.ya-prompt') : null;
    if (!t || !root.contains(t)) return;
    let code = t.dataset.key || null;
    if (!code) { const k = t.querySelector('kbd'); if (k) code = codeOf(k.dataset.k || k.textContent); }
    if (!code) return;
    e.preventDefault(); e.stopPropagation();
    t.classList.add('dn'); setTimeout(() => t.classList.remove('dn'), 160);
    tapKey(code);
  });
  try { coarseOnly = matchMedia('(pointer:coarse) and (hover:none)').matches; } catch (_) { coarseOnly = false; }
  addEventListener('resize', () => { mmCssT = 0; });
  addEventListener('keydown', e => {
    kbUsed = true;
    if (e.code === 'F1') { e.preventDefault(); hudHidden = !hudHidden; on(hud, hudHidden, 'off'); on(E.toasts, hudHidden, 'off'); }
    else if (e.code === 'F3') { e.preventDefault(); fpsOn = !fpsOn; on(fpsEl, fpsOn); }
    else if (G.mode === 'title' && !e.repeat) {
      if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); selMode(modeSel - 1); }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); selMode(modeSel + 1); }
    }
  });
  if (G.mode !== 'title') onStart();
}

// ───────────────────────── v2.1: devices, pad helpers, layout keeping ─────────────────────────
function devSync() {
  const d = device();
  if (d !== lastDev) {
    const b = document.body.classList;
    b.remove('yk-dev-kb', 'yk-dev-pad', 'yk-dev-touch'); b.add('yk-dev-' + d);
    lastDev = d; promptKey = hintKey = '';
  }
  const t = document.body.classList.contains('touch');
  if (t !== lastTouch) { lastTouch = t; mmCssT = 0; }
  if (mmCssT <= 0) { mmCssT = 1e9; mmResize(); }
}
// minimap size follows the CSS variable --mm (200 desktop · 172 short screens · 132 phone · 172 tablet)
function mmResize() {
  if (!E.mm || !mmCtx) return;
  const v = parseFloat(getComputedStyle(E.mm).getPropertyValue('--mm')) || 200;
  mmDpr = Math.min(2, devicePixelRatio || 1);
  const px = Math.round(v * mmDpr);
  mmCss = v;
  if (mmCtx.canvas.width !== px) { mmCtx.canvas.width = px; mmCtx.canvas.height = px; }
}
// gamepad on the full map: a stick moves a cursor, Ⓐ sets / clears the waypoint there
function mapPad(inp, rdt) {
  const pd = inp.pad; if (!pd || !pd.on) return;
  const ax = Math.abs(pd.rx) + Math.abs(pd.ry) > 0.05 ? pd.rx : pd.lx, ay = Math.abs(pd.rx) + Math.abs(pd.ry) > 0.05 ? pd.ry : pd.ly;
  if (Math.abs(ax) + Math.abs(ay) > 0.05) {
    mapCur.on = true;
    mapCur.x = clamp(mapCur.x + ax * Math.abs(ax) * rdt * 260 + ax * rdt * 40, BOUND.x0 - 10, BOUND.x1 + 10);
    mapCur.z = clamp(mapCur.z + ay * Math.abs(ay) * rdt * 260 + ay * rdt * 40, BOUND.z0 - 10, BOUND.z1 + 10);
    bigT = Math.min(bigT, 0.03);
  }
  if (pd.btn[0] && !pd.prev[0]) { if (!mapCur.on) { mapCur.on = true; bigT = 0; } else mapSet(mapCur.x, mapCur.z, 14); }
}
// right stick scrolls whatever list is open (a modal panel, the pause menu, the title's side column)
function padScroll(inp, rdt) {
  const pd = inp.pad; if (!pd || !pd.on || Math.abs(pd.ry) < 0.08) return;
  const t = scrollTarget(); if (t) t.scrollTop += pd.ry * Math.abs(pd.ry) * rdt * 1100 + pd.ry * rdt * 200;
}
const SCROLL_SEL = ['.yk-panel.on .yk-pb', '.ya-panel.on .bd', '.yk-scroll', '.yk-pause.on .pn', '.yk-title:not(.gone) .col2'];
function scrollTarget() {
  for (let i = 0; i < SCROLL_SEL.length; i++) {
    const e = root.querySelector(SCROLL_SEL[i]);
    if (e && e.scrollHeight > e.clientHeight + 2 && e.offsetParent !== null) return e;
  }
  return null;
}
// rewrite <kbd> key names inside prompt-like containers for the device in use (other modules' prompts included)
const REL_CLS = ['ya-prompt', 'yk-relabel', 'vn-prompt', 'vn-foot'];
let vnPrompt = null, vnBuffs = null;
function relabelKbds() {
  const d = lastDev;
  _kbds.length = 0;
  for (let c = 0; c < REL_CLS.length; c++) {
    const list = root.getElementsByClassName(REL_CLS[c]);
    for (let i = 0; i < list.length; i++) { const ks = list[i].getElementsByTagName('kbd'); for (let j = 0; j < ks.length; j++) _kbds.push(ks[j]); }
  }
  for (const id of ['prompt', 'hint']) { const ks = E[id] && E[id].getElementsByTagName('kbd'); if (ks) for (let j = 0; j < ks.length; j++) _kbds.push(ks[j]); }
  for (let i = 0; i < _kbds.length; i++) {
    const k = _kbds[i];
    if (k.dataset.k == null) k.dataset.k = k.textContent;
    const want = keyLabel(k.dataset.k, d);
    if (k.textContent !== want) k.textContent = want;
  }
}
// keep the top of the screen tidy: objective → activity timer (touch) → toasts → job banner / result card, each below
// the one before when they would overlap; and tell touch.js where the money block ends (--yk-trb)
const _r0 = { top: 0, bottom: 0, left: 0, right: 0 };
let runEl = null, trb = -1;
function setMt(e, px) { px = Math.max(0, Math.round(px)); if (e._mt !== px) { e._mt = px; e.style.marginTop = px ? px + 'px' : ''; } }
function stackUpdate() {
  const touch = lastTouch;
  let bottom = -1, l = 1e9, r = -1e9;
  if (E.obj._c_on) { const b = E.obj.getBoundingClientRect(); bottom = b.bottom; l = b.left; r = b.right; }
  if (!runEl || !runEl.isConnected) runEl = root.querySelector('.ya-run');
  if (runEl) {
    if (touch && bottom >= 0 && runEl.classList.contains('on')) {
      const b = runEl.getBoundingClientRect(), top0 = b.top - (runEl._mt || 0);
      setMt(runEl, bottom + 6 - top0);
      bottom = top0 + (runEl._mt || 0) + b.height; l = Math.min(l, b.left); r = Math.max(r, b.right);
    } else if (touch) {
      setMt(runEl, 0);
      if (runEl.classList.contains('on')) { const b = runEl.getBoundingClientRect(); bottom = Math.max(bottom, b.bottom); l = Math.min(l, b.left); r = Math.max(r, b.right); }
    }
  }
  // right column (keyboard layout): money / heat block → activity timer → venue buff chips, each below the one before
  if (!vnBuffs || !vnBuffs.isConnected) vnBuffs = root.querySelector('.vn-buffs');
  let rb = E.tr.getBoundingClientRect().bottom;
  for (let i = 0; i < 2; i++) {
    const e = i === 0 ? runEl : vnBuffs; if (!e) continue;
    const vis = touch ? false : i === 0 ? e.classList.contains('on') : e.children.length > 0;
    if (i === 0 && touch) continue;          // touch: the timer sits next to the minimap (above)
    if (!vis) { setMt(e, 0); continue; }
    const b = e.getBoundingClientRect(), top0 = b.top - (e._mt || 0);
    setMt(e, rb + 6 > top0 ? rb + 6 - top0 : 0);
    rb = Math.max(rb, top0 + (e._mt || 0) + b.height);
  }
  const items = [E.toasts, E.mstart, E.slab];
  // short screens (phones): the result card keeps its own place and the toasts wait while it shows
  const short = innerHeight < 520, slabUp = !!E.slab._c_on;
  on(E.toasts, short && slabUp, 'hold');
  for (let i = 0; i < items.length; i++) {
    const e = items[i];
    if (i === 2 && short) { setMt(e, 0); continue; }
    const vis = i === 0 ? e.children.length > 0 && !(short && slabUp) : e._c_on;
    if (!vis) { if (i === 0) setMt(e, 0); continue; }
    const b = e.getBoundingClientRect(), top0 = b.top - (e._mt || 0);
    const side = b.right > l && b.left < r;
    setMt(e, side && bottom > top0 - 6 ? bottom + 8 - top0 : 0);
    if (i === 0) { bottom = Math.max(bottom, top0 + (e._mt || 0) + b.height); l = Math.min(l, b.left); r = Math.max(r, b.right); }
  }
  if (touch) {
    const b = E.tr.getBoundingClientRect(), v = Math.round(b.bottom + 8);
    if (Math.abs(v - trb) > 1) { trb = v; document.documentElement.style.setProperty('--yk-trb', v + 'px'); }
  }
}

// ───────────────────────── round 3: weapon slot, hit feedback, NPC tags, crime toasts ─────────────────────────
const TAGN = 4, HMN = 4, TAGS = [], HMS = [];
let wLast = null, wAmLast = -2, wShowT = 0, stripT = 0, stripKey = '', fightT = 0, hurtT = 0, lastHitT = -9, armedLast = null;
const crimeT = {};
const _pp = { x: 0, y: 0 }, _wi = { name: '', jp: '', style: '' }, _own = [];
let vw = 1280, vh = 720;
function wTable(id) {
  const W = combat && combat.WEAPONS; if (!W) return null;
  if (Array.isArray(W)) { for (let i = 0; i < W.length; i++) if (W[i] && W[i].id === id) return W[i]; return null; }
  return typeof W === 'object' ? W[id] || null : null;
}
function wInfo(id) {
  const w = wTable(id), f = WPN_FALL[id];
  _wi.name = f ? f.name : (w && (w.en || w.name)) || String(id || '');
  _wi.jp = f ? f.jp : (w && w.jp) || '';
  _wi.style = (w && w.style) || (id === 'shuriken' ? 'throw' : '');
  return _wi;
}
const wIcon = id => WPN_SVG[id] || WPN_SVG.shuriken;
// owned weapons in table order (fists always); stand-in while combat.js is missing: fists + the one in hand
function ownedList() {
  _own.length = 0;
  const cur = (G.combat && G.combat.weapon) || 'fists', owns = fn(combat, 'owns');
  const W = combat && combat.WEAPONS;
  const ids = Array.isArray(W) ? W.map(w => w && w.id).filter(Boolean) : (W && typeof W === 'object' ? Object.keys(W) : WPN_IDS);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]; let ok = id === 'fists' || id === cur;
    if (!ok && owns) { try { ok = !!owns(id); } catch (_) { ok = false; } }
    if (ok) _own.push(id);
  }
  if (!_own.length) _own.push('fists');
  return _own;
}
function ammoOf(id) { const a = call(combat, 'ammo', id); return typeof a === 'number' && isFinite(a) ? a : null; }
function showStrip() {
  const list = ownedList(), cur = (G.combat && G.combat.weapon) || 'fists', key = list.join(',') + '|' + cur;
  if (key !== stripKey) {
    stripKey = key;
    htm(E.wStrip, list.map(id => `<i class="${id === cur ? 'sel' : ''}">${wIcon(id)}</i>`).join(''));
  }
  stripT = 1.8; wShowT = Math.max(wShowT, 3.2);
}
// world → screen (css px) with the camera of this frame; false when behind the camera
function project(x, y, z, out) {
  const c = G.camera; if (!c) return false;
  const m = c.matrixWorldInverse.elements, q = c.projectionMatrix.elements;
  const ex = m[0] * x + m[4] * y + m[8] * z + m[12], ey = m[1] * x + m[5] * y + m[9] * z + m[13], ez = m[2] * x + m[6] * y + m[10] * z + m[14];
  if (ez > -0.3) return false;
  const cx = q[0] * ex + q[4] * ey + q[8] * ez + q[12], cy = q[1] * ex + q[5] * ey + q[9] * ez + q[13], cw = q[3] * ex + q[7] * ey + q[11] * ez + q[15];
  if (!(cw > 1e-4)) return false;
  out.x = (cx / cw * 0.5 + 0.5) * vw; out.y = (0.5 - cy / cw * 0.5) * vh;
  return out.x > -80 && out.x < vw + 80 && out.y > -80 && out.y < vh + 80;
}
function tagFor(ped) {
  let best = null, bt = 1e9;
  for (let i = 0; i < TAGS.length; i++) { const t = TAGS[i]; if (t.ped === ped) return t; if (t.t < bt) { bt = t.t; best = t; } }
  best.ped = ped; best.hp = best.max = (ped && typeof ped.hpMax === 'number' && ped.hpMax > 0) ? ped.hpMax : 100; best.word = 0;
  htm(best.w, ''); on(best.hbW, !!(ped && ped.static), 'no');   // clerks and customers are never hurt: no health bar
  return best;
}
function pedFrac(t) {
  const p = t.ped;
  if (p && typeof p.hpMax === 'number' && p.hpMax > 0 && typeof p.hp === 'number') return clamp(p.hp / p.hpMax, 0, 1);
  return clamp(t.hp / (t.max || 100), 0, 1);
}
function hitMarker(x, y, z, big) {
  let m = HMS[0];
  for (let i = 1; i < HMS.length; i++) if (HMS[i].t < m.t) m = HMS[i];
  m.x = x; m.y = y; m.z = z; m.t = 0.24; lastHitT = G.time || 0;
  on(m.el, false); on(m.el, !!big, 'big'); void m.el.offsetWidth; on(m.el, true);
}
function onHitEv(d) {
  if (!d || G.mode !== 'play' || !isFinite(d.x) || !isFinite(d.z)) return;
  fightT = 6; wShowT = Math.max(wShowT, 4);
  hitMarker(d.x, isFinite(d.y) ? d.y : 1.25, d.z, d.lethal || (d.dmg || 0) >= 50);
}
function onPedHit(d) {
  if (!d || !d.ped || G.mode !== 'play' || d.by === 'ped') return;
  const t = tagFor(d.ped);
  t.hp = Math.max(0, t.hp - (d.dmg || 12)); t.t = 2; fightT = 6;
  if ((G.time || 0) - lastHitT > 0.15 && d.by !== 'vehicle') hitMarker(d.ped.x, (d.ped.gy || 0) + 1.3, d.ped.z, false);
}
function pedWord(d, words, dead) {
  if (!d || !d.ped || G.mode !== 'play' || d.by === 'ped') return;
  const t = tagFor(d.ped);
  if (dead) t.hp = 0;
  t.t = Math.max(t.t, 1.8); t.word = 1.8;
  htm(t.w, `${words[0]}<small>${words[1]}</small>`); on(t.w, !!dead, 'dead'); on(t.hbW, !!dead, 'no');
}
function onCrime(d) {
  if (!d || G.mode !== 'play' || !(d.seen === true || d.seen > 0)) return;
  const c = CRIME_TXT[d.kind] || CRIME_TXT.assault, k = CRIME_TXT[d.kind] ? d.kind : 'assault', now = G.time || 0;
  if (now < (crimeT[k] || -1e9)) return;
  crimeT[k] = now + 9;
  toast(c[0], c[1], 2600);
}
function combatUpdate(rdt, p, car, modal) {
  const cs = G.combat || null, own = !!(cs && (cs.owner === 'combat' || fn(combat, 'cycle')));
  const id = (cs && cs.weapon) || 'fists', armed = !!(cs && (cs.armed || (id !== 'fists' && cs.weapon)));
  if (fightT > 0) fightT -= rdt;
  if (wShowT > 0) wShowT -= rdt;
  // Q / LT on foot: show the strip even when only fists are owned (the press is never silent)
  const inp = G.input;
  if (inp && !car && !modal && !mapOpen && G.mode === 'play' && !document.body.classList.contains('photo') && inp.actHit('weapon')) showStrip();
  if (id !== wLast) {
    const first = wLast === null; wLast = id;
    const w = wInfo(id);
    htm(E.wIc, wIcon(id)); txt(E.wJp, w.jp); txt(E.wEn, w.name); wAmLast = -2;
    if (!first) showStrip();
    if (id !== 'fists') tip('fight', 0.4);
  }
  if (armed !== armedLast) { armedLast = armed; on(E.wpn, armed, 'armed'); }
  const am = (id === 'shuriken' || _wi.style === 'throw') ? ammoOf(id) : null, ak = am == null ? -1 : am;
  if (ak !== wAmLast) { wAmLast = ak; txt(E.wAm, am == null ? '' : '×' + am); on(E.wAm, am === 0, 'out'); }
  const show = (own || armed) && !car && !modal && (armed || wShowT > 0 || fightT > 0);
  on(E.wpn, show); on(root, show, 'wpnon');
  on(E.runMk, !!(p && p.runOn) && !car && !modal && !p.dead && G.mode === 'play'); on(E.runMk, stripT > 0, 'strip');
  if (stripT > 0) { stripT -= rdt; if (stripT <= 0) on(E.wStrip, false); else on(E.wStrip, show); }
  // NPC tags (health bar + status word over whoever was hit) and hit markers, projected every frame while alive
  let any = false;
  for (let i = 0; i < TAGS.length; i++) if (TAGS[i].t > 0) any = true;
  for (let i = 0; i < HMS.length; i++) if (HMS[i].t > 0) any = true;
  if (!any) return;
  vw = root.clientWidth || innerWidth; vh = root.clientHeight || innerHeight;
  if (G.camera && G.camera.updateMatrixWorld) G.camera.updateMatrixWorld();
  for (let i = 0; i < TAGS.length; i++) {
    const t = TAGS[i]; if (t.t <= 0) continue;
    t.t -= rdt; if (t.word > 0) t.word -= rdt;
    const pd = t.ped;
    if (t.t <= 0 || !pd || pd.state === 'gone' || modal) { t.t = 0; t.ped = null; on(t.el, false); continue; }
    const down = pd.dead || pd.down || pd.state === 'down';
    const y = (pd.gy || 0) + (down ? 0.75 : (pd.h || 1.7) + 0.32);
    if (!project(pd.x, y, pd.z, _pp)) { on(t.el, false); continue; }
    const f = pedFrac(t);
    sty(t.hb, 'transform', `scaleX(${f.toFixed(2)})`); on(t.hb, f < 0.35, 'lo');
    sty(t.el, 'transform', `translate(${Math.round(_pp.x)}px,${Math.round(_pp.y)}px) translate(-50%,-100%)`);
    on(t.el, true);
  }
  for (let i = 0; i < HMS.length; i++) {
    const m = HMS[i]; if (m.t <= 0) continue;
    m.t -= rdt;
    if (m.t <= 0 || !project(m.x, m.y, m.z, _pp)) { m.t = Math.min(m.t, 0); on(m.el, false); continue; }
    sty(m.el, 'transform', `translate(${Math.round(_pp.x)}px,${Math.round(_pp.y)}px)`);
  }
}

// ───────────────────────── update ─────────────────────────
export function update(dt) {
  if (!root) return;
  const rdt = G.rawDt || dt || 0.016;
  const inp = G.input;

  devSync();
  // title
  if (G.mode === 'title') {
    if (inp) {
      // a gamepad moves input.js's focus ring (the focused mode becomes the selected one); keyboard arrows come through
      // the keydown listener; this only covers a pad without the focus ring (no input.js menu support)
      const padOn = !!(inp.pad && inp.pad.on);
      if (!padOn) padY = 0;
      if (inp.actHit('accept')) startMode(MODES[modeSel][0]);
      padScroll(inp, rdt);
    }
    return;
  }
  if (!started) onStart();

  // global keys
  const modal = !!G.modal;
  if (modal !== lastModal) { lastModal = modal; on(root, modal, 'modal'); document.body.classList.toggle('yk-modal', modal); if (modal && mapOpen) setMap(false); }
  const mid = modal ? String(G.modal) : '';
  if (mid !== lastModalId) { lastModalId = mid; if (mid) root.dataset.modal = mid; else delete root.dataset.modal; }
  const car = !!(G.player && G.player.inVehicle);
  if (car !== lastCar) { lastCar = car; on(root, car, 'incar'); promptKey = hintKey = ''; }
  const photo = document.body.classList.contains('photo');
  if (photo !== lastPhoto) { lastPhoto = photo; if (photo && mapOpen) setMap(false); }
  if (inp && !modal) {
    if (inp.actHit('pause')) {
      if (mapOpen) setMap(false);
      else if (G.mode === 'play') G.setPaused(true);
      else if (G.mode === 'pause') G.setPaused(false);
    } else if (inp.actHit('map') && G.mode === 'play') setMap(!mapOpen);
    else if (inp.actHit('back')) { if (mapOpen) setMap(false); else if (G.mode === 'pause') G.setPaused(false); }   // Ⓑ / Q / Backspace
    if (mapOpen) mapPad(inp, rdt);
  }
  if (inp && (modal || G.mode === 'pause')) padScroll(inp, rdt);
  if (inp && G.modal === 'photo' && (inp.hit('KeyN') || (inp.pad && inp.pad.on && inp.pad.btn[5] && !inp.pad.prev[5]))) setPhotoTime(ptSel < 0 ? 1 : ptSel + 1);
  if (fpsOn) {
    fpsAcc += rdt; fpsN++; fpsT -= rdt;
    if (fpsT <= 0) {
      fpsT = 0.25;
      const s = G.stats ? G.stats() : {};
      txt(fpsEl, `${(fpsN / Math.max(1e-3, fpsAcc)).toFixed(0)} fps · ${(1000 * fpsAcc / Math.max(1, fpsN)).toFixed(1)} ms · ${s.calls} calls · ${((s.tris || 0) / 1000).toFixed(0)}k tris · ${s.vehicles} cars · ${s.peds} peds${s.errors ? ' · ' + s.errors + ' err' : ''} · ${G.quality.level}`);
      fpsAcc = 0; fpsN = 0;
    }
  }
  if (G.mode === 'pause') return;

  const p = G.player;
  // money (animated count)
  moneyTarget = G.money;
  on(E.money, moneyTarget > shownMoney + 0.5, 'up'); on(E.money, moneyTarget < shownMoney - 0.5, 'dn');
  if (shownMoney !== moneyTarget) {
    const d = moneyTarget - shownMoney;
    shownMoney = Math.abs(d) < 1 ? moneyTarget : shownMoney + d * Math.min(1, rdt * 6) + Math.sign(d) * Math.min(Math.abs(d), rdt * 40);
  }
  htm(E.moneyTxt, '<b>¥</b>' + Math.round(shownMoney).toLocaleString('en-US'));

  // clock + weather glyph
  const h = ((G.clock && G.clock.hour) || 0) % 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  txt(E.time, (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm);
  const envS = G.env || {}, rain = envS.rain || 0;
  const wx = rain > 0.7 ? 'storm' : rain > 0.12 ? 'rain' : (envS.night || 0) > 0.5 ? (rain > 0.05 ? 'cloud' : 'moon') : (rain > 0.05 ? 'cloud' : 'sun');
  htm(E.wx, GLYPH[wx]);

  // heat
  const gh = Math.floor(G.heat || 0);
  if (gh !== lastGHeat) { lastGHeat = gh; setHeat(gh); }
  const ev = !!call(police, 'isEvading');
  if (E.bust) {
    const bp = gh > 0 && overT < 0 ? (call(police, 'getBustProgress') || 0) : 0;
    on(E.bust, bp > 0.04 && bp < 1);
    if (bp > 0.04) sty(E.bustBar, 'transform', `scaleX(${bp.toFixed(3)})`);
  }
  on(E.heat, ev && heatLvl > 0, 'evade');
  if (heatWhyT > 0 && (heatWhyT -= rdt) <= 0) on(E.heatWhy, false);

  // objective
  const o = call(missions, 'getObjective');
  if (o && (o.title || o.text)) {
    on(E.obj, true);
    txt(E.objTT, o.title || '');
    txt(E.objTX, devKeys(o.text || '', lastDev));
    if (o.timer != null && isFinite(o.timer)) {
      const t = Math.max(0, o.timer), m = Math.floor(t / 60), s = Math.floor(t % 60);
      txt(E.objTM, '残り ' + m + ':' + (s < 10 ? '0' : '') + s);
      on(E.objTM, t < 10, 'warn');
    } else txt(E.objTM, '');
    txt(E.objPG, devKeys(o.progress || '', lastDev));
  } else on(E.obj, false);

  if (p) {
    // health
    const hp = clamp(Math.round(p.health ?? 100), 0, 100);
    if (hp !== hpLast) {
      if (hp < hpLast && G.mode === 'play' && !p.dead) {   // hurt: red edge, bar flash, the fight look for a while
        hurtT = 0.22; fightT = Math.max(fightT, 6);
        on(E.hp, false, 'hit'); void E.hp.offsetWidth; on(E.hp, true, 'hit');
      }
      hpT = 3; hpLast = hp;
    }
    if (hpT > 0) hpT -= rdt;
    const inFight = fightT > 0 || !!(G.combat && G.combat.armed) || (G.heat || 0) >= 1;
    on(E.hp, hp < 100 || hpT > 0 || (inFight && !car));
    on(E.hp, (fightT > 0 || hp < 50) && !car, 'fight');
    sty(E.hpBar, 'transform', `scaleX(${hp / 100})`);
    sty(E.hpGhost, 'transform', `scaleX(${hp / 100})`);
    on(E.hpWrap, hp < 30, 'low');
    txt(E.hpV, hp);
    const mk = Math.max(0, Math.floor(p.medkits || 0));
    on(E.mk, mk > 0); on(E.hp, mk > 0, 'mk'); if (mk > 0) txt(E.mkN, '×' + mk);
    if (hurtT > 0) hurtT -= rdt;
    const dead = !!p.dead || overT >= 0;
    on(E.hurt, hurtT > 0 && !dead);
    on(E.hurt, hp > 0 && hp < 25 && !dead && hurtT <= 0, 'low');
    combatUpdate(rdt, p, car, modal);
    // on a Tokyo Tower deck: the height, quietly, under the money
    const rm = p.room, ric = rm && ROOM_ICON[rm.kind];
    const alt = ric && ric.tower && rm.upper ? (rm.kind === 'towerdeck' ? 150 : rm.kind === 'towertop' ? 250 : Math.round(rm.y || 0)) : 0;
    if (alt !== E.alt._a) { E.alt._a = alt; on(E.alt, alt > 0); if (alt > 0) { txt(E.altJ, ric.jp || '展望'); txt(E.altM, alt + ' m'); } }

    // district + road
    const x = p.pos.x, z = p.pos.z;
    if ((G.frame & 7) === 0 || district === null) {
      const d = districtAt(x, z);
      if (d && d.id !== district) {
        district = d.id;
        txt(E.distK, d.jp); txt(E.distR, d.name); on(E.distK, false, 'long');
        on(E.dist, true); districtT = 4.5;
      }
      const r = roadAt(x, z);
      if (r) htm(E.road, `<span class="jp">${esc(r.jp)}</span><small>${esc(r.name)}</small>`);
      else htm(E.road, `<span class="jp">${esc(d ? d.jp : '')}</span><small>${esc(d ? d.name : '')}</small>`);
    }
    if (districtT > 0 && (districtT -= rdt) <= 0) on(E.dist, false);

    // vehicle panel
    const v = p.inVehicle;
    on(E.veh, !!v);
    if (v) {
      if (v !== vehShown) { vehShown = v; if (vehNameT <= 0) { const s = v.spec || {}; htm(E.vName, `<span class="jp">${esc(s.jp || '')}</span>${esc(s.name || v.type || '')}`); on(E.vName, true); vehNameT = 4; } }
      const kmh = Math.min(999, Math.round(Math.abs(v.speed || 0) * 3.6));
      txt(E.vSpd, kmh);
      sty(E.sBar, 'transform', `scaleX(${Math.min(1, kmh / 330).toFixed(3)})`);
      const boosting = !!(G.fx && G.fx.boost > 0);
      on(E.veh, boosting, 'boost'); on(E.veh, kmh >= 200, 'fast');
      const n2 = v.nitro;
      on(E.nitro, typeof n2 !== 'number', 'none');
      if (typeof n2 === 'number') {
        const f = clamp(n2, 0, 1);
        sty(E.nitroB, 'transform', `scaleX(${f.toFixed(3)})`);
        txt(E.nitroV, boosting ? '噴射' : f >= 0.999 ? 'READY' : Math.round(f * 100) + '%');
        on(E.nitro, boosting, 'burn'); on(E.nitro, !boosting && f >= 0.999, 'ready'); on(E.nitro, !boosting && f < 0.15, 'low');
      }
      let gear = 'N';
      if ((v.speed || 0) < -0.5 || v.gear === -1) gear = 'R';
      else if (typeof v.gear === 'number') gear = v.gear > 0 ? String(v.gear) : (Math.abs(v.speed || 0) > 0.5 ? '1' : 'N');
      else gear = Math.abs(v.speed || 0) > 0.5 ? 'D' : 'N';
      txt(E.vGear, gear); on(E.vGear, gear === 'R', 'r');
      const vh = clamp(Math.round(v.health ?? 100), 0, 100);
      sty(E.vDmg, 'transform', `scaleX(${vh / 100})`); on(E.vDmgWrap, vh < 35, 'low'); txt(E.vDmgV, vh);
    } else vehShown = null;
    if (vehNameT > 0 && (vehNameT -= rdt) <= 0) on(E.vName, false);
    if (radioT > 0 && (radioT -= rdt) <= 0) on(E.vRadio, false);
  }

  // prompt
  const ex = call(missions, 'getExtras');
  extrasUpdate(ex);
  const pr = call(player, 'getPrompt') || (ex && ex.vend) || null;
  // venues.js draws its own prompt in the same slot: while it is up the HUD's prompt, hint and tip wait
  if (!vnPrompt || !vnPrompt.isConnected) vnPrompt = root.querySelector('.vn-prompt');
  const vnOn = !!(vnPrompt && !modal && vnPrompt.classList.contains('on'));
  let prOn = false;
  if ((pr || extPrompt) && overT < 0 && !mapOpen && !vnOn) {
    const k = (pr ? 'p' + pr : 'x' + extPrompt) + '|' + lastDev;
    if (k !== promptKey) {
      promptKey = k;
      let code = null;
      if (pr) {
        const s = String(pr), m = s.match(/^\s*\[?([A-Za-z0-9]{1,6}|Enter|Space)\]?\s*[·:\-–]?\s*(.*)$/);
        if (m && m[2] && (s.trim().startsWith('[') || m[1].length === 1)) { htm(E.prompt, `<kbd>${esc(m[1])}</kbd><span>${esc(m[2])}</span>`); code = codeOf(m[1]); }
        else htm(E.prompt, `<span>${esc(s)}</span>`);
      } else {
        htm(E.prompt, extPrompt);
        const kb = E.prompt.querySelector('kbd'); code = extCode || (kb ? codeOf(kb.textContent) : null);
      }
      if (code) E.prompt.dataset.key = code; else delete E.prompt.dataset.key;
      on(E.prompt, !!code, 'tap');
      relT = 0;
    }
    prOn = true;
  }
  on(E.prompt, prOn);
  const hs = ex && ex.hint && overT < 0 && !mapOpen && !subCur && !prOn && !vnOn ? devText(String(ex.hint)) : '';
  if (hs) {
    const k = hs + '|' + lastDev;
    if (k !== hintKey) {
      hintKey = k; const hh = hintHTML(hs);
      htm(E.hint, hh.h);
      if (hh.code) E.hint.dataset.key = hh.code; else delete E.hint.dataset.key;
      on(E.hint, !!hh.code, 'tap'); relT = 0;
    }
  }
  on(E.hint, !!hs);
  if (--relT <= 0) { relT = 3; relabelKbds(); }

  // tips: one line at a time — a prompt, hint or subtitle (touch: same slot) holds the tip
  if (E.tip) {
    tipUpdate(rdt, prOn || !!hs || vnOn || (lastTouch && !!subCur) || mapOpen);
    sty(E.tip, 'visibility', overT >= 0 || endT > 0 ? 'hidden' : 'visible');
  }
  if (--stackT <= 0) { stackT = 6; stackUpdate(); }

  // subtitles
  if (subCur) {
    subT -= rdt;
    if (subT <= 0) { subCur = null; on(E.sub, false); subT = -0.25; }
  } else if (subT < 0) subT += rdt;
  if (!subCur && subT >= 0 && subQ.length) {
    subCur = subQ.shift();
    htm(E.sub, (subCur.speaker ? `<b>${esc(subCur.speaker)}</b>` : '') + esc(subCur.line));
    on(E.sub, true);
    subT = clamp(1.6 + subCur.line.length * 0.05, 2.6, 5.5);
  }

  // banners
  if (mStartT > 0 && (mStartT -= rdt) <= 0) on(E.mstart, false);
  if (slabT > 0 && (slabT -= rdt) <= 0) on(E.slab, false);
  if (endT > 0 && ((endT -= rdt) <= 0 || overT >= 0)) { endT = 0; on(E.end, false); }

  // overlay (fade to black after a while; safety clear if nobody respawns us)
  if (overT >= 0) {
    overT += rdt;
    if (overT > 3.4 && !E.over.classList.contains('dark')) E.over.classList.add('dark');
    if (overT > 14) clearOverlay();
  }

  // minimap & big map
  updateRoute(rdt);
  if (E.gps) {
    const show = !!route.pts && !hudHidden;
    on(E.gps, show);
    if (show) { txt(E.gpsT, fmtDist(route.dist)); if (E.gps._gc !== route.col) { E.gps._gc = route.col; E.gps.style.setProperty('--gc', route.col); } }
  }
  mmAcc += rdt;
  const pv = p && p.inVehicle, fastMap = pv && Math.abs(pv.speed || 0) > 14 && G.quality && G.quality.level !== 'low';
  if (!hudHidden && !photo && !modal && mmAcc >= (fastMap ? 0.012 : 0.033)) { drawMinimap(mmAcc); mmAcc = 0; }
  if (mapOpen) { bigT -= rdt; if (bigT <= 0) { bigT = 0.2; drawBigMap(); } }
}
