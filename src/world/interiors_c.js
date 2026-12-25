// interiors_c.js — round-3 street rooms, group C. Each room is furnished by its own module in ./rooms3/ (one file per room kind);
// this file only calls them, so that one broken room can never take the others down. Lead file: do not edit.
import { G } from '../core/g.js';
import * as dojo from './rooms3/dojo.js';
import * as gym from './rooms3/gym.js';
import * as sento from './rooms3/sento.js';
import * as hotel from './rooms3/hotel.js';
import * as pharmacy from './rooms3/pharmacy.js';

export const parts = { dojo, gym, sento, hotel, pharmacy };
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
