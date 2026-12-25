// interiors_d.js — round-3 street rooms, group D. Each room is furnished by its own module in ./rooms3/ (one file per room kind);
// this file only calls them, so that one broken room can never take the others down. Lead file: do not edit.
import { G } from '../core/g.js';
import * as sushi from './rooms3/sushi.js';
import * as karaoke from './rooms3/karaoke.js';
import * as books from './rooms3/books.js';
import * as catcafe from './rooms3/catcafe.js';
import * as electronics from './rooms3/electronics.js';

export const parts = { sushi, karaoke, books, catcafe, electronics };
const LIST = Object.keys(parts).map(k => ({ k, m: parts[k], off: false }));

function fail(p, where, e) {
  p.off = true;
  G.errors.push('rooms3/' + p.k + '.' + where + ': ' + (e && e.stack || e));
  console.error('[rooms3/' + p.k + '.' + where + ']', e);
}

export async function init() {
  for (const p of LIST) {
    try { if (p.m.init) await p.m.init(); } catch (e) { fail(p, 'init', e); }
  }
}

export function update(dt) {
  for (let i = 0; i < LIST.length; i++) {
    const p = LIST[i];
    if (p.off || !p.m.update) continue;
    try { p.m.update(dt); } catch (e) { fail(p, 'update', e); }
  }
}

export function stats() {
  const o = {};
  for (const p of LIST) o[p.k] = p.off ? 'OFF (error)' : (p.m.stats ? p.m.stats() : null);
  return o;
}
