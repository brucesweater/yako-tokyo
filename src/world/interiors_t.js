// interiors_t.js — the three Tokyo Tower rooms. Each room is furnished by its own module in ./rooms3/ (one file per room kind);
// this file only calls them, so that one broken room can never take the others down. Lead file: do not edit.
import { G } from '../core/g.js';
import * as towerlobby from './rooms3/towerlobby.js';
import * as towerdeck from './rooms3/towerdeck.js';
import * as towertop from './rooms3/towertop.js';

export const parts = { towerlobby, towerdeck, towertop };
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
