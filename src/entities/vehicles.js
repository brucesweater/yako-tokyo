// vehicles.js — vehicle models (procedural, instanced per type) + driving physics.
// THE VEHICLE CONTRACT — every Vehicle has:
//   type:string            one of VEHICLE_TYPES
//   spec:object            VEHICLE_SPECS[type]: {name, jp, len, wid, hgt, mass, maxSpeed (m/s), seats, value (yen)}
//                          (+ physics extras: accel, brake, grip, wb (wheelbase), wr (wheel radius), steer, drive)
//   group:THREE.Group      in the scene; model faces +Z; origin at ground level, centre of the car
//   pos:THREE.Vector3      === group.position
//   yaw:number             heading; forward = (sin yaw, cos yaw). Steering RIGHT decreases yaw.
//   vel:THREE.Vector3      world velocity (m/s)        speed:number  signed speed along heading (m/s)
//   controls:{throttle:-1..1 (negative = brake, then reverse), steer:-1..1 (+ = right), handbrake:boolean, horn:boolean}
//   driver: null | 'player' | 'ai' | 'police'
//   kinematic:boolean      true = the owner (traffic.js) moves it with setPose()/speed; physics is skipped, visuals still run
//   parked:boolean         asleep until touched
//   health:0..100          rpm:0..1  slip:0..1 (tyre slide, for audio/smoke)  braking:boolean  siren:boolean  lightsOn:boolean
//   halfL, halfW, radius   collision size
//   ai:any                 free slot for the owner (traffic / police)
//   setPose(x, z, yaw, keepVel=false)    damage(amount)    color (hex)
// Extras: gear (-1 R, 0 N, 1..5), signal (-1 left | 0 | 1 right), hazard:boolean, vacant (taxi 空車 sign, default true),
//   dead:boolean (health 0 → engine dead), removed:boolean.
// Rendering: every type's geometry is built once and drawn with InstancedMeshes (body / glass / trim / lamps / near
// detail), plus global instanced wheels, number plates and headlight pools — ~45 draw calls for the whole fleet.
// v.group stays an (empty) Group that follows the car so other modules can read or attach to it; hiding it hides the car.
// PROGRESS NOTES (round 3, cars3): DONE spec.roofH / spec.bonnetH (all 14 types), hitVehicle(v, dmg, info) (dent + crack
// decals, health, rocking, parked-car alarm → event 'alarm' {vehicle, on}, v.struckT/struckX/struckZ for traffic.js),
// landOn(v, x, z, vy) (heave + settle), fallback 'hit' {target:'vehicle'} listener. Fields: v.dents, v.alarm, v.hits.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — far wheels (beyond 80 m, back at 70 m: 12-sided tyre + rim disc,
// 2 extra instanced draw calls); per-car frustum culling was already in (onScreen). v._farW is the per-car LOD flag.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { resolveCircle, groundY } from '../world/layout.js';
import { rng, clamp, lerp, smoothstep, damp, angleDiff, canvasTex, mergeGeos, boxAt, place, tint, JP_FONT } from '../core/util.js';

export const VEHICLE_TYPES = ['kei', 'sedan', 'taxi', 'sport', 'van', 'keitruck', 'police', 'bus', 'supercar', 'hatch', 'suv', 'bike', 'scooter', 'pbike'];
// v2 drive model: accel = launch acceleration (m/s², first gear, before grip limits); power = power-to-mass (W/kg ÷ 1, i.e.
// m²/s³): above the crossover speed the drive is power-limited (accel = power / speed). maxSpeed is the governed top speed;
// aero drag is sized from power and maxSpeed. 0–100 km/h / top (km/h): kei 9.5/150 · hatch 6.0/215 · sedan 7.2/200 ·
// taxi 8.5/180 · suv 7.8/195 · sport 4.2/265 · supercar 2.9/330 · van 10/160 · keitruck 11.5/130 · police 5.0/250 ·
// bus 16/110 · bike 3.0/280 · scooter 0–60 4.5/105 · pbike 3.4/250. drive: 'FF' | 'FR' | 'AWD'.
export const VEHICLE_SPECS = {
  kei: { name: 'Kei Car', jp: '軽自動車', len: 3.39, wid: 1.475, hgt: 1.7, mass: 880, maxSpeed: 41.7, seats: 4, value: 400000,
    accel: 5.3, power: 52, brake: 9.5, grip: 0.98, wb: 2.46, wr: 0.28, steer: 0.62, drive: 'FF' },
  sedan: { name: 'Sedan', jp: 'セダン', len: 4.6, wid: 1.75, hgt: 1.45, mass: 1400, maxSpeed: 55.6, seats: 4, value: 1200000,
    accel: 6.9, power: 66, brake: 10.5, grip: 1.04, wb: 2.72, wr: 0.315, steer: 0.58, drive: 'FR' },
  taxi: { name: 'Taxi', jp: 'タクシー', len: 4.5, wid: 1.7, hgt: 1.6, mass: 1450, maxSpeed: 50, seats: 4, value: 900000,
    accel: 5.9, power: 56, brake: 10, grip: 1.0, wb: 2.7, wr: 0.31, steer: 0.6, drive: 'FR' },
  sport: { name: 'Sports Coupe', jp: 'スポーツ', len: 4.4, wid: 1.8, hgt: 1.28, mass: 1300, maxSpeed: 73.6, seats: 2, value: 4200000,
    accel: 11.9, power: 112, brake: 12, grip: 1.14, wb: 2.55, wr: 0.32, steer: 0.56, drive: 'FR' },
  van: { name: 'Van', jp: 'バン', len: 4.7, wid: 1.7, hgt: 1.98, mass: 1850, maxSpeed: 44.4, seats: 2, value: 1500000,
    accel: 5.0, power: 49, brake: 9, grip: 0.92, wb: 2.57, wr: 0.3, steer: 0.6, drive: 'FR' },
  keitruck: { name: 'Kei Truck', jp: '軽トラ', len: 3.39, wid: 1.475, hgt: 1.78, mass: 780, maxSpeed: 36.1, seats: 2, value: 350000,
    accel: 4.35, power: 44, brake: 8.5, grip: 0.92, wb: 1.9, wr: 0.27, steer: 0.66, drive: 'FR' },
  police: { name: 'Patrol Car', jp: 'パトカー', len: 4.7, wid: 1.78, hgt: 1.5, mass: 1500, maxSpeed: 69.4, seats: 4, value: 0,
    accel: 10, power: 94, brake: 11.5, grip: 1.1, wb: 2.78, wr: 0.32, steer: 0.58, drive: 'FR' },
  bus: { name: 'City Bus', jp: '路線バス', len: 10.5, wid: 2.49, hgt: 3.05, mass: 10500, maxSpeed: 30.6, seats: 40, value: 0,
    accel: 4.2, power: 31, brake: 7, grip: 0.86, wb: 5.3, wr: 0.48, steer: 0.62, drive: 'FR' },
  supercar: { name: 'Supercar', jp: 'スーパーカー', len: 4.55, wid: 1.96, hgt: 1.14, mass: 1450, maxSpeed: 91.7, seats: 2, value: 18000000,
    accel: 17.2, power: 167, brake: 13, grip: 1.22, wb: 2.65, wr: 0.34, steer: 0.54, drive: 'AWD' },
  hatch: { name: 'Hot Hatch', jp: 'ホットハッチ', len: 4.05, wid: 1.76, hgt: 1.44, mass: 1250, maxSpeed: 59.7, seats: 4, value: 2200000,
    accel: 8.3, power: 85, brake: 11.5, grip: 1.1, wb: 2.55, wr: 0.32, steer: 0.6, drive: 'FF' },
  suv: { name: 'SUV', jp: 'SUV', len: 4.6, wid: 1.86, hgt: 1.7, mass: 1750, maxSpeed: 54.2, seats: 5, value: 3200000,
    accel: 6.4, power: 61, brake: 10, grip: 1.02, wb: 2.7, wr: 0.36, steer: 0.58, drive: 'AWD' },
  // bikes: two wheels on the centre line, narrow collision, visual lean (v.lean); rider = seat point in the vehicle frame
  bike: { name: 'Sport Bike', jp: 'スポーツバイク', len: 2.08, wid: 0.74, hgt: 1.15, mass: 280, maxSpeed: 77.8, seats: 2, value: 1600000,
    accel: 14.7, power: 168, brake: 11.5, grip: 1.15, wb: 1.42, wr: 0.31, steer: 0.5, drive: 'FR', bike: true, rider: { y: 0.9, z: -0.22 } },
  scooter: { name: 'Delivery Scooter', jp: 'デリバリースクーター', len: 1.85, wid: 0.7, hgt: 1.32, mass: 190, maxSpeed: 29.2, seats: 1, value: 250000,
    accel: 6.2, power: 40, brake: 9, grip: 1.0, wb: 1.3, wr: 0.25, steer: 0.55, drive: 'FR', bike: true, rider: { y: 0.86, z: -0.3 } },
  pbike: { name: 'Police Bike', jp: '白バイ', len: 2.2, wid: 0.9, hgt: 1.42, mass: 340, maxSpeed: 69.4, seats: 1, value: 0,
    accel: 14.3, power: 141, brake: 11.5, grip: 1.12, wb: 1.5, wr: 0.32, steer: 0.5, drive: 'FR', bike: true, rider: { y: 0.94, z: -0.26 } },
};

// ───────────────────────── body shapes (side profiles, metres from the rear bumper) ─────────────────────────
// belt = top of the lower body (bonnet / waist / boot), roof = cabin line (glasshouse), sill = body bottom.
// eF / eR round the nose and tail: [plan radius, plan depth, top radius, top depth, bottom radius, bottom depth]
// (each a fraction of its radius) — a rounded bumper in plan and side view instead of a flat slab.
const SEDAN = { sill: 0.30, crown: 0.05, rf: 0.80, fo: 0.93, step: 0.19,
  eF: [.42, .5, .22, .45, .16, .5], eR: [.36, .45, .16, .4, .14, .45],
  belt: [[0, .84], [.12, .93], [.9, .985], [1.25, .98], [3.3, .93], [4.2, .855], [4.6, .76]],
  roof: [[1.0, .985], [1.3, 1.16], [1.6, 1.34], [1.9, 1.415], [2.3, 1.445], [2.85, 1.43], [3.12, 1.33], [3.38, 1.13], [3.58, .935]],
  pillars: [2.36], seams: [3.3, 2.36, 1.36], tail: 'wide', headW: .36, headH: .115, tailW: .36, tailH: .13 };
function scaleModel(m, k) {
  const sk = a => a.map(p => [p[0] * k, p[1]]);
  return { ...m, belt: sk(m.belt), roof: sk(m.roof), pillars: m.pillars.map(z => z * k), seams: m.seams.map(z => z * k), fo: m.fo * k };
}
const MODELS = {
  sedan: SEDAN,
  police: { ...scaleModel(SEDAN, 4.7 / 4.6), livery: 'police', bar: true, rf: 0.8 },
  taxi: { sill: 0.31, crown: 0.04, rf: 0.84, fo: 0.9, step: 0.17,
    eF: [.32, .45, .16, .4, .13, .45], eR: [.3, .4, .12, .35, .12, .4],
    belt: [[0, .88], [.1, .96], [1.0, 1.0], [3.3, .975], [4.15, .93], [4.5, .82]],
    roof: [[.98, 1.0], [1.25, 1.2], [1.55, 1.44], [1.85, 1.52], [2.9, 1.52], [3.12, 1.41], [3.42, 1.14], [3.6, .975]],
    pillars: [2.38], seams: [3.32, 2.38, 1.38], tail: 'wide', headW: .34, headH: .12, tailW: .32, tailH: .15, andon: true },
  sport: { sill: 0.25, crown: 0.06, rf: 0.74, fo: 0.9, step: 0.17, fender: 0.075,
    eF: [.5, .55, .24, .4, .15, .5], eR: [.42, .5, .18, .4, .14, .45],
    belt: [[0, .86], [.1, .92], [.7, .94], [1.4, .9], [2.95, .80], [3.9, .70], [4.4, .60]],
    roof: [[.5, .94], [.9, 1.05], [1.35, 1.19], [1.75, 1.255], [2.25, 1.265], [2.6, 1.17], [2.9, .98], [3.05, .81]],
    pillars: [], seams: [2.92, 1.5], tail: 'wide', headW: .4, headH: .085, tailW: .44, tailH: .085 },
  supercar: { sill: 0.19, crown: 0.04, rf: 0.66, fo: 1.05, step: 0.17, fender: 0.05,
    eF: [.6, .55, .18, .3, .1, .4], eR: [.38, .45, .12, .35, .1, .4],
    belt: [[0, .84], [.1, .9], [.9, .92], [1.6, .86], [2.7, .74], [3.5, .75], [4.0, .65], [4.55, .47]],
    roof: [[.55, .92], [1.05, .98], [1.6, 1.09], [2.0, 1.135], [2.4, 1.12], [2.85, .93], [3.25, .70]],
    pillars: [], seams: [2.75, 1.65], tail: 'wide', headW: .42, headH: .065, tailW: .52, tailH: .06, noGrille: true },
  van: { sill: 0.32, crown: 0.025, rf: 0.9, fo: 0.72, step: 0.2,
    eF: [.26, .4, .12, .35, .1, .4], eR: [.12, .5, 0, 0, .08, .4],
    belt: [[0, .98], [.06, 1.02], [3.9, 1.02], [4.32, .99], [4.7, .86]],
    roof: [[0, 1.86], [.07, 1.93], [.2, 1.96], [3.7, 1.96], [3.95, 1.7], [4.2, 1.3], [4.36, 1.04]],
    pillars: [3.12, 1.78, .45], seams: [3.75, 3.1, 1.75], tail: 'tall', headW: .3, headH: .13, rearGlass: [1.25, 1.8, .64] },
  kei: { sill: 0.30, crown: 0.04, rf: 0.86, fo: 0.5, step: 0.16,
    eF: [.36, .5, .2, .45, .14, .5], eR: [.2, .45, .06, .4, .1, .4],
    belt: [[0, .95], [.06, 1.0], [2.3, .98], [2.95, .94], [3.39, .80]],
    roof: [[0, 1.32], [.06, 1.46], [.18, 1.65], [.3, 1.69], [2.2, 1.69], [2.42, 1.56], [2.72, 1.22], [2.92, .97]],
    pillars: [1.62, .56], seams: [2.36, 1.62, .78], tail: 'tall', headW: .3, headH: .13 },
  keitruck: { z0: 1.98, sill: 0.34, crown: 0.02, rf: 0.88, fo: 0.6, step: 0.16,
    eF: [.24, .4, .12, .35, .1, .4], eR: [.06, .5, 0, 0, 0, 0],
    belt: [[1.98, 1.0], [3.2, .98], [3.39, .88]],
    roof: [[1.98, 1.75], [2.04, 1.78], [2.7, 1.78], [2.92, 1.48], [3.2, 1.03]],
    pillars: [], seams: [2.95, 2.1], tail: 'truck', headW: .26, headH: .14, rearGlass: [1.22, 1.62, .55], bed: true },
  bus: { sill: 0.42, crown: 0.03, rf: 0.92, fo: 2.3, step: 0.35, smooth: 0.015, pw: 0.06,
    eF: [.14, .6, .05, .4, 0, 0], eR: [.12, .6, 0, 0, 0, 0],
    belt: [[0, 1.10], [.06, 1.16], [10.44, 1.16], [10.5, 1.12]],
    roof: [[0, 2.84], [.08, 2.97], [.3, 3.02], [10.2, 3.02], [10.4, 2.96], [10.5, 1.28]],
    pillars: [1.05, 2.2, 3.35, 4.5, 5.65, 6.8, 7.95, 9.1], seams: [], tail: 'tall', headW: .3, headH: .15, headY: .78,
    rearGlass: [1.9, 2.75, 1.0], dest: true, livery: 'bus' },
  // v2: three-door hot hatch (the starter car) — short overhangs, wide shoulders, near-upright hatch, roof spoiler
  hatch: { sill: 0.27, crown: 0.05, rf: 0.79, fo: 0.8, step: 0.15, fender: 0.09, spoiler: true, g0: 0.66, gBody: true,
    eF: [.42, .5, .22, .45, .16, .5], eR: [.3, .45, .14, .4, .12, .45],
    belt: [[0, .87], [.1, .955], [.45, .995], [1.1, .985], [2.4, .955], [3.2, .91], [3.72, .84], [4.05, .71]],
    roof: [[.2, .99], [.32, 1.14], [.5, 1.275], [.78, 1.355], [1.15, 1.405], [1.6, 1.432], [2.0, 1.44], [2.3, 1.39], [2.66, 1.16], [2.9, .965]],
    pillars: [1.42], seams: [2.9, 1.42], tail: 'wide', headW: .4, headH: .1, tailW: .38, tailH: .11 },
  suv: { sill: 0.42, crown: 0.045, rf: 0.84, fo: 0.92, step: 0.18, fender: 0.12, rails: true,
    eF: [.36, .5, .2, .45, .14, .5], eR: [.28, .45, .14, .4, .12, .45],
    belt: [[0, 1.05], [.1, 1.13], [.6, 1.165], [3.2, 1.145], [3.55, 1.135], [4.15, 1.085], [4.6, .95]],
    roof: [[.12, 1.18], [.2, 1.45], [.31, 1.635], [.5, 1.70], [2.65, 1.712], [2.92, 1.63], [3.22, 1.41], [3.5, 1.19]],
    pillars: [2.12], seams: [3.38, 2.12, 1.0], tail: 'wide', headW: .4, headH: .11, tailW: .4, tailH: .12, g0: 0.5 },
};
// Round 3: heights above the ground a person can stand on (player.js lands on them). roofH = top of the roof;
// bonnetH = the lower deck: the bonnet, the kei truck's load bed, or = roofH when there is no real bonnet (vans, kei, bus).
// Bikes: 0 for both (nothing to stand on). Taken from the body profiles, so they match the drawn shells.
for (const t of VEHICLE_TYPES) {
  const s = VEHICLE_SPECS[t], M = MODELS[t];
  if (s.bike || !M) { s.roofH = 0; s.bonnetH = 0; continue; }
  let top = 0; for (const k of M.roof) top = Math.max(top, k[1]);
  const rEnd = M.roof[M.roof.length - 1][0], nose = s.len - rEnd;
  s.roofH = +top.toFixed(3);
  s.bonnetH = M.bed ? 0.72 : nose < 0.6 ? s.roofH : +(pl(M.belt, (rEnd + s.len) / 2) + (M.crown || 0)).toFixed(3);
}
// Lamp / grille layout of the passenger cars, in front view (x from the centre line, +x side; mirrored).
// head: [inner x, outer x, height, inner-top drop], tail: [inner x, outer x, height] or 'tall' (kei: upright corner lamps).
const FACE = {
  sedan: { head: [.37, .85, .115, .025], tail: [.40, .85, .13], grille: .33, intake: .52 },
  police: { head: [.37, .865, .115, .025], tail: [.40, .865, .13], grille: .33, intake: .52 },
  taxi: { head: [.38, .825, .12, 0], tail: [.42, .825, .15], grille: .35, intake: .45, hTop: .04 },
  sport: { head: [.44, .875, .085, .035], tail: [.34, .875, .085], grille: .3, intake: .62, tTop: .04 },
  supercar: { head: [.5, .955, .065, .04], tail: [.28, .955, .06], grille: 0, intake: .5, vents: true, tTop: .035 },
  kei: { head: [.30, .71, .13, 0], tail: 'tall', grille: .27, intake: .42 },
  hatch: { head: [.40, .845, .095, .03], tail: [.36, .845, .1], grille: .34, intake: .66, tTop: .06 },
  suv: { head: [.42, .87, .11, .02], tail: [.42, .885, .12], grille: .4, intake: .56, tTop: .05 },
};

// ───────────────────────── paint palettes (weighted, realistic Japanese street mix) ─────────────────────────
const PAL = {
  common: [[0xeceef0, 30], [0xf5f2ea, 8], [0xb6bbc1, 16], [0x111214, 14], [0x5c6168, 10], [0x1f2b45, 5], [0x6e1418, 4], [0x4a3328, 2], [0xa89a80, 4], [0x2c3b31, 2], [0x8a8f95, 5]],
  kei: [[0xeceef0, 20], [0xf5f2ea, 8], [0xb6bbc1, 10], [0x111214, 8], [0x9ec4d6, 8], [0xa9d0bb, 6], [0xe9d9a8, 6], [0xc23a36, 4], [0x6b4a36, 5], [0xd38ea2, 3], [0x3a5a8c, 4]],
  sport: [[0xeceef0, 14], [0x111214, 14], [0xb6bbc1, 8], [0xa8161a, 12], [0x1d3f8f, 10], [0xe0a91b, 6], [0xd2581c, 5], [0x2f6d3a, 4], [0x5c6168, 8], [0x6c2b91, 3]],
  taxi: [[0x1e4d36, 10], [0x111214, 10], [0xe5b417, 6], [0x2a3f74, 5], [0xd8d4c8, 4], [0x8c1c22, 3], [0xe07a1f, 3]],
  van: [[0xeceef0, 50], [0xb6bbc1, 15], [0x111214, 10], [0x5c6168, 8], [0x1f2b45, 5], [0xa89a80, 5]],
  keitruck: [[0xeceef0, 75], [0xb6bbc1, 10], [0x2f4f8a, 6], [0x2f5a3a, 5], [0xd94a2b, 4]],
};
const PAL_OF = { kei: 'kei', sedan: 'common', taxi: 'taxi', sport: 'sport', van: 'van', keitruck: 'keitruck', supercar: 'sport',
  hatch: 'hatch', suv: 'common', bike: 'bike', scooter: 'scooter' };
PAL.hatch = [[0xeceef0, 18], [0xd8141c, 16], [0x1d47b8, 12], [0x111214, 12], [0xf0b81a, 6], [0x8a8f95, 8], [0x2f7d4a, 5], [0xe8e2d0, 6], [0x8fcf2a, 3], [0xf06a12, 4], [0x1f8c8c, 3]];
PAL.sport.push([0x8fcf2a, 2], [0xf06a12, 3], [0x1f8c8c, 3], [0x4a1f7a, 2]);
PAL.bike = [[0x111214, 18], [0xc8141a, 14], [0x1a3fae, 12], [0xeceef0, 12], [0x2a8c3c, 8], [0xe07a12, 6], [0x6a6e74, 6]];
PAL.scooter = [[0xeceef0, 20], [0xd23a30, 10], [0x2e8f8a, 10], [0xf0c419, 8], [0x111214, 8], [0x8fb7d8, 6]];
const RIM_COL = { kei: 0xd0d3d6, sedan: 0xc9ccd0, taxi: 0xb9bcc0, sport: 0xffffff, van: 0xc8cbce, keitruck: 0xe0e0dc, police: 0x9a9da2, bus: 0xd0d0d0, supercar: 0x8a8a8a,
  hatch: 0xffffff, suv: 0xffffff, bike: 0xffffff, scooter: 0xffffff, pbike: 0xe0e2e4 };
const vr = rng(91337);
function pickW(list) { let t = 0; for (const p of list) t += p[1]; let x = vr() * t; for (const p of list) { x -= p[1]; if (x <= 0) return p[0]; } return list[0][0]; }
/** Paint finish: 0 solid, 1 metallic (flake darkens at grazing angles), 2 pearl (colour shifts toward blue-violet at the edges). */
function defaultFinish(type, c) {
  if (type === 'police' || type === 'pbike' || type === 'bus' || type === 'taxi' || type === 'keitruck') return 0;
  const r = (c >> 16 & 255) / 255, g = (c >> 8 & 255) / 255, b = (c & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), x = vr();
  if (type === 'van') return x < 0.8 ? 0 : 1;
  if (mn > 0.85) return x < 0.55 ? 2 : 0;                  // whites: pearl or plain
  if (mx - mn < 0.12) return x < 0.85 ? 1 : 0;             // silvers, greys, blacks: mostly metallic
  return x < 0.45 ? 1 : x < 0.7 ? 2 : 0;
}
/** Second tone for the roof (two-tone), or null. Kei cars get pale roofs, sporty cars black ones. */
function defaultTone(type, c) {
  const x = vr();
  if (type === 'kei') return x < 0.2 ? (c === 0xeceef0 || c === 0xf5f2ea ? 0x6b4a36 : 0xf2efe6) : null;
  if (type === 'hatch' || type === 'sport' || type === 'supercar') return x < 0.22 && c !== 0x111214 ? 0x0e0f11 : null;
  if (type === 'suv') return x < 0.12 && c !== 0x111214 ? 0x16171a : null;
  return null;
}
function defaultColor(type) {
  if (type === 'police' || type === 'pbike') return 0xf2f2f2;
  if (type === 'bus') return 0xffffff;
  return pickW(PAL[PAL_OF[type] || 'common']);
}

// ───────────────────────── shared state ─────────────────────────
const MAXI = 100, MAXV = 160;          // instances per type, vehicles drawn in total
const TYPES = {};                       // per-type render data
let ready = false;
const MAT = {};
let plateMesh, plateCell, tyreMesh, rimMesh, caliperMesh, poolMesh, glow, smoke, fire, skid, spots = [];
// round 3.1 (pfs): far wheels — beyond WHEEL_FAR m (hysteresis) a car's four wheels are a 12-sided tyre + a flat rim disc in
// the rim colour (≈150 triangles instead of ≈1,200 each: a wheel there is 4–5 px across, its spokes cannot be seen).
let tyreFar = null, rimFar = null;
const WHEEL_FAR = 80, WHEEL_NEAR = 70;
// AI rider jacket colours per bike type (leathers / delivery-firm jackets / police blue)
const JACKETS = { bike: [0x15161a, 0x9c1418, 0x1b3a8c, 0x6a6e75, 0x2a7a3a, 0x3b3f46, 0xc0561a], scooter: [0xd8611c, 0xc42a2a, 0x23887f, 0x3a8a2e, 0x2a4b9a], pbike: [0x23386a] };
const SOOT = new THREE.Color(0x231f1c), RIMS = {}, CAL_GREY = new THREE.Color(0x3a3c40);
const g9 = 9.81;

// plate atlas: 4 columns × 16 rows of 256×128 cells
const PL = { cols: 4, rows: 16, white: [0, 27], yellow: [28, 39], green: [40, 49], black: [50, 53], police: [54, 59], decalPolice: 60, decalTaxi: 61 };
function cellUV(i, out) { out.x = (i % PL.cols) / PL.cols; out.y = 1 - (Math.floor(i / PL.cols) + 1) / PL.rows; return out; }
function plateFor(type) {
  const r = (a) => a[0] + Math.floor(vr() * (a[1] - a[0] + 1));
  if (type === 'kei') return r(PL.yellow);
  if (type === 'keitruck') return vr() < 0.7 ? r(PL.yellow) : r(PL.black);
  if (type === 'taxi' || type === 'bus') return r(PL.green);
  if (type === 'van') return vr() < 0.5 ? r(PL.green) : r(PL.white);
  if (type === 'police' || type === 'pbike') return r(PL.police);
  return r(PL.white);
}

// lamp atlas regions (px in a 512×256 canvas)
const LAT = { W: 512, H: 256, white: [6, 6, 40, 244], kusha: [64, 8, 120, 56], andon: [200, 8, 300, 96], dest: [64, 140, 440, 76] };
function rectUV(r) { return [r[0] / LAT.W, 1 - (r[1] + r[3]) / LAT.H, (r[0] + r[2]) / LAT.W, 1 - r[1] / LAT.H]; }

// ───────────────────────── textures ─────────────────────────
function makePlateAtlas() {
  const pr = rng(4242);
  const hira = 'さすせそたちつてとなにぬねのはひふほまみむめもやゆよらるろ';
  const hiraC = 'あいうえかきくけこを';
  return canvasTex(1024, 2048, (ctx) => {
    ctx.clearRect(0, 0, 1024, 2048);
    const fmt = (n) => {
      if (n >= 1000) return `${Math.floor(n / 100)}-${String(n % 100).padStart(2, '0')}`;
      const s = String(n); return '・'.repeat(4 - s.length) + (s.length === 3 ? s[0] + ' ' + s.slice(1) : s);
    };
    // 62: van livery (invented laundry firm), 63: bus-side advert (invented soda)
    { const x = 2 * 256, y = 15 * 128;
      ctx.fillStyle = '#1d4f9c'; ctx.beginPath(); ctx.moveTo(x + 6, y + 108); ctx.bezierCurveTo(x + 80, y + 86, x + 170, y + 128, x + 250, y + 100); ctx.lineTo(x + 250, y + 116); ctx.bezierCurveTo(x + 170, y + 140, x + 80, y + 100, x + 6, y + 122); ctx.fill();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `bold 46px ${JP_FONT}`; ctx.fillText('灯町クリーニング', x + 128, y + 40, 240);
      ctx.fillStyle = '#c8282e'; ctx.font = `bold 17px ${JP_FONT}`; ctx.fillText('AKARI CLEANING  集配いたします  0120-00-4141', x + 128, y + 80, 244); }
    { const x = 3 * 256, y = 15 * 128;
      const g = ctx.createLinearGradient(x, y, x + 256, y + 128); g.addColorStop(0, '#16206b'); g.addColorStop(1, '#3a8fd6');
      ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x + 4, y + 6, 248, 116, 8); ctx.fill();
      ctx.fillStyle = '#f4e9a8'; ctx.beginPath(); ctx.arc(x + 206, y + 46, 30, 0, 7); ctx.fill();
      ctx.fillStyle = '#16206b'; ctx.beginPath(); ctx.arc(x + 218, y + 38, 26, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `bold 44px ${JP_FONT}`; ctx.fillText('月見ソーダ', x + 16, y + 48, 170);
      ctx.font = `bold 16px ${JP_FONT}`; ctx.fillStyle = '#ffe36a'; ctx.fillText('TSUKIMI SODA  ·  新発売  夜にしゅわっと。', x + 16, y + 96, 228); }
    for (let i = 0; i < 62; i++) {
      const x = (i % 4) * 256, y = Math.floor(i / 4) * 128;
      if (i === PL.decalPolice) {
        ctx.fillStyle = '#0b0b0c'; ctx.font = `bold 60px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('灯町警察', x + 128, y + 66, 244); continue;
      }
      if (i === PL.decalTaxi) {
        ctx.font = `bold 54px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(10,12,16,0.9)'; ctx.strokeText('灯町交通', x + 128, y + 58, 236);
        ctx.fillStyle = '#f3efe4'; ctx.fillText('灯町交通', x + 128, y + 58, 236);
        ctx.font = `bold 18px ${JP_FONT}`; ctx.lineWidth = 4; ctx.strokeText('AKARI KŌTSŪ  03-0000-8181', x + 128, y + 96, 236);
        ctx.fillText('AKARI KŌTSŪ  03-0000-8181', x + 128, y + 96, 236); continue;
      }
      let bg = '#f3f3ee', fg = '#0f5a32', cls = pr() < 0.6 ? '300' : '500', hs = hira;
      if (i >= PL.yellow[0] && i <= PL.yellow[1]) { bg = '#f0c419'; fg = '#141414'; cls = '580'; }
      else if (i >= PL.green[0] && i <= PL.green[1]) { bg = '#0f5a33'; fg = '#f2f2ec'; cls = pr() < 0.5 ? '500' : '400'; hs = hiraC; }
      else if (i >= PL.black[0] && i <= PL.black[1]) { bg = '#121212'; fg = '#f0c419'; cls = '480'; hs = hiraC; }
      else if (i >= PL.police[0]) { cls = '300'; }
      const g = ctx.createLinearGradient(0, y, 0, y + 128);
      g.addColorStop(0, bg); g.addColorStop(1, bg);
      ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x + 3, y + 3, 250, 122, 10); ctx.fill();
      ctx.strokeStyle = fg; ctx.globalAlpha = 0.55; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x + 7, y + 7, 242, 114, 8); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; for (const bx of [62, 194]) { ctx.beginPath(); ctx.arc(x + bx, y + 17, 5, 0, 7); ctx.fill(); }
      ctx.fillStyle = fg; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
      ctx.font = `bold 30px ${JP_FONT}`; ctx.fillText(`灯町 ${cls}`, x + 128, y + 44);
      ctx.font = `bold 32px ${JP_FONT}`; ctx.fillText(hs[Math.floor(pr() * hs.length)], x + 30, y + 106);
      ctx.font = `bold 66px ${JP_FONT}`; ctx.fillText(fmt(1 + Math.floor(pr() * 9998)), x + 146, y + 114, 196);
      // subtle grime
      const dg = ctx.createLinearGradient(0, y + 60, 0, y + 128); dg.addColorStop(0, 'rgba(40,30,20,0)'); dg.addColorStop(1, 'rgba(40,30,20,0.18)');
      ctx.fillStyle = dg; ctx.beginPath(); ctx.roundRect(x + 3, y + 3, 250, 122, 10); ctx.fill();
    }
  }, { aniso: 4 });
}
function makeLampAtlas() {
  return canvasTex(LAT.W, LAT.H, (ctx) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, LAT.W, LAT.H);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 52, 256);
    const [kx, ky, kw, kh] = LAT.kusha;
    ctx.fillStyle = '#050505'; ctx.fillRect(kx, ky, kw, kh);
    ctx.fillStyle = '#ff2a1a'; ctx.font = `bold 44px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('空車', kx + kw / 2, ky + kh / 2 + 2, kw - 8);
    const [ax, ay, aw, ah] = LAT.andon;
    const ag = ctx.createLinearGradient(0, ay, 0, ay + ah); ag.addColorStop(0, '#fff7e2'); ag.addColorStop(1, '#ffe2a8');
    ctx.fillStyle = ag; ctx.fillRect(ax, ay, aw, ah);
    ctx.fillStyle = '#7a1a12'; ctx.font = `bold 50px ${JP_FONT}`; ctx.fillText('灯町交通', ax + aw / 2, ay + 40, aw - 16);
    ctx.fillStyle = '#20304a'; ctx.font = `bold 22px ${JP_FONT}`; ctx.fillText('AKARI TAXI', ax + aw / 2, ay + 78, aw - 16);
    const [dx, dy, dw, dh] = LAT.dest;
    ctx.fillStyle = '#060504'; ctx.fillRect(dx, dy, dw, dh);
    ctx.fillStyle = '#ffb02a'; ctx.font = `bold 40px ${JP_FONT}`; ctx.textAlign = 'left';
    ctx.fillText('急行', dx + 12, dy + dh / 2 + 2);
    ctx.font = `bold 44px ${JP_FONT}`; ctx.fillText('灯町駅前', dx + 112, dy + dh / 2 + 2);
    ctx.font = `bold 20px ${JP_FONT}`; ctx.fillText('Akarimachi Sta.', dx + 300, dy + dh / 2 + 2, 132);
  }, { mip: false, aniso: 1 });
}
function makeGlowTex() {
  return canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.12, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  }, { srgb: false, aniso: 1 });
}
function makeSmokeTex() {
  const r = rng(77);
  return canvasTex(128, 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.283, d = r() * 30, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, rad = 18 + r() * 26;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, `rgba(255,255,255,${0.16 + r() * 0.12})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    }
    const m = ctx.createRadialGradient(64, 64, 30, 64, 64, 64); m.addColorStop(0, 'rgba(0,0,0,0)'); m.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = m; ctx.fillRect(0, 0, 128, 128);
  }, { srgb: false, aniso: 1 });
}
function makePoolTex() {
  return canvasTex(128, 256, (ctx) => {
    const img = ctx.createImageData(128, 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 128; x++) {
      const u = (x - 63.5) / 64, v = y / 255;              // v = 0 next to the car
      const along = Math.pow(1 - v, 1.3) * smoothstep(0, 0.08, v);
      const spread = 0.35 + 0.65 * v, across = Math.max(0, 1 - Math.pow(Math.abs(u) / spread, 2));
      const a = Math.min(1, along * across * 1.2);
      const i = (y * 128 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 * a; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false, aniso: 2 });
}

// ───────────────────────── model building ─────────────────────────
function pl(keys, z) {
  const n = keys.length;
  if (z <= keys[0][0]) return keys[0][1];
  if (z >= keys[n - 1][0]) return keys[n - 1][1];
  for (let i = 1; i < n; i++) if (z <= keys[i][0]) {
    const a = keys[i - 1], b = keys[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / Math.max(1e-6, b[0] - a[0]);
  }
  return keys[n - 1][1];
}
const pls = (k, z, h) => (pl(k, z - h) + 2 * pl(k, z) + pl(k, z + h)) * 0.25;

/** Quarter-ellipse round-off: 0 beyond r, k·r at the very end. */
const qr = (de, r, k) => (r > 0 && de < r) ? k * r * (1 - Math.sqrt(Math.max(0, 1 - (1 - de / r) * (1 - de / r)))) : 0;
const E0 = [0.2, 0.35, 0, 0, 0, 0];
function makeSection(M, s) {
  const L = s.len, z0 = M.z0 || 0, hw = s.wid / 2, axF = L - M.fo, axR = axF - s.wb, Ra = s.wr + 0.065;
  const axles = M.bed ? [axF] : [axF, axR], eF = M.eF || E0, eR = M.eR || E0;
  let roofMax = 0; for (const k of M.roof) roofMax = Math.max(roofMax, k[1]);
  const r0 = M.roof[0][0], r1 = M.roof[M.roof.length - 1][0], sm = M.smooth ?? 0.05;
  return (z, o) => {
    const dR = z - z0, dF = L - z, de = Math.min(dR, dF), e = dF < dR ? eF : eR;
    const belt0 = pls(M.belt, z, sm), belt = belt0 - qr(de, e[2], e[3]);
    let top = belt + M.crown;
    if (z >= r0 - 1e-6 && z <= r1 + 1e-6) top = Math.max(top, pls(M.roof, z, sm));
    const c = clamp((top - belt - M.crown) / Math.max(0.05, roofMax - belt0 - M.crown), 0, 1);
    let yb = M.sill, w = hw - qr(de, e[0], e[1]);
    if (de < 0.5) yb -= (dF < dR ? 0.05 : 0.025) * (1 - de / 0.5);
    yb += qr(de, e[4], e[5]);
    for (let i = 0; i < axles.length; i++) {
      const d = Math.abs(z - axles[i]);
      if (d < Ra) yb = Math.max(yb, s.wr + Math.sqrt(Ra * Ra - d * d));
      if (d < Ra + 0.25) w += 0.014 * (1 - d / (Ra + 0.25));
    }
    yb = Math.min(yb, belt - (M.fender ?? 0.14));
    o.yb = yb; o.belt = belt; o.top = top; o.c = c; o.w = w; o.rw = hw * M.rf; o.crown = M.crown;
    return o;
  };
}
function halfRing(S, o) {
  const yb = S.yb, belt = S.belt, top = S.top, w = S.w, c = S.c, h = belt - yb, cr = S.crown;
  const uw = lerp(w - 0.08, S.rw, c);
  o[0] = 0; o[1] = yb;
  o[2] = w - 0.10; o[3] = yb;
  o[4] = w - 0.03; o[5] = yb + Math.min(0.035, h * 0.1);
  o[6] = w - 0.006; o[7] = yb + h * 0.17;
  o[8] = w; o[9] = yb + h * 0.52;
  o[10] = w - 0.016; o[11] = yb + h * 0.85;
  o[12] = w - 0.045; o[13] = belt;
  o[14] = w - 0.08; o[15] = belt + 0.013;
  o[16] = lerp(w - 0.115, uw + 0.015, c); o[17] = lerp(belt + 0.026, top - 0.055, c);
  o[18] = lerp(w - 0.26, uw - 0.05, c); o[19] = lerp(belt + cr * 0.72, top - 0.006, c);
  o[20] = lerp(w * 0.5, uw * 0.5, c); o[21] = lerp(belt + cr * 0.95, top + 0.012, c);
  o[22] = 0; o[23] = lerp(belt + cr, top + 0.016, c);
}
const INSET = [[0, .86], [.012, .935], [.035, .975], [.07, .994], [.11, 1]];
const END_OFF = [0.012, 0.035, 0.07, 0.11, 0.17, 0.25, 0.35];

/** The lofted body: smooth paint shell + glass, sharing vertices, with rounded ends, wheel arches and livery.
 * Also returns `surf`: queries on the exact rendered shell, used to lay lamps, grilles, shut lines and handles onto it. */
function buildLoft(type, M, s, sec) {
  const L = s.len, hl = L / 2, z0 = M.z0 || 0, axF = L - M.fo, axR = axF - s.wb, Ra = s.wr + 0.065;
  const zs = [z0, L];
  for (const k of M.belt) zs.push(k[0]);
  for (const k of M.roof) zs.push(k[0]);
  for (const o of END_OFF) zs.push(z0 + o, L - o);
  for (const a of (M.bed ? [axF] : [axF, axR])) for (const f of [-1, -.72, -.38, 0, .38, .72, 1]) zs.push(a + f * Ra);
  const seams = M.seams || [], pw = M.pw || 0.045, pillars = M.pillars || [];
  for (const pz of pillars) zs.push(pz - pw, pz + pw);
  if (M.livery === 'police') for (const sz of [seams[0], seams[2]]) zs.push(sz - 0.006, sz + 0.006);
  if (M.g0) zs.push(M.g0);
  zs.sort((a, b) => a - b);
  const Z0 = [];
  for (const z of zs) { if (z < z0 - 1e-6 || z > L + 1e-6) continue; if (!Z0.length || z - Z0[Z0.length - 1] > 0.005) Z0.push(z); }
  Z0[0] = z0; Z0[Z0.length - 1] = L;
  const Z = [Z0[0]];
  for (let i = 1; i < Z0.length; i++) {
    const gap = Z0[i] - Z0[i - 1], n = Math.max(1, Math.ceil(gap / M.step - 1e-6));
    for (let j = 1; j < n; j++) Z.push(Z0[i - 1] + gap * j / n);
    Z.push(Z0[i]);
  }
  const NS = Z.length, RN = 22, half = new Float32Array(24), S = {};
  const nv = NS * RN + 2 * (RN + 1);
  const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3), cs = new Float32Array(NS), R = new Float32Array(NS * 24);
  const zone = new Float32Array(nv);   // 1 on the roof panel: drawn in the second (two-tone) paint colour
  const isPillar = z => { for (const p of pillars) if (Math.abs(z - p) < pw - 1e-4) return true; return false; };
  const inset = d => { if (d >= .11) return 1; for (let i = 1; i < INSET.length; i++) if (d <= INSET[i][0]) { const a = INSET[i - 1], b = INSET[i]; return lerp(a[1], b[1], (d - a[0]) / (b[0] - a[0])); } return 1; };
  const rgb = [1, 1, 1];
  const vcol = (z, k, c, pil) => {
    let r = 1, g = 1, b = 1;
    if (M.livery === 'bus') {
      if (k <= 1) r = g = b = 0.05;
      else if (k <= 4) { r = 0.16; g = 0.40; b = 0.29; }
      else if (k <= 6) { r = 0.93; g = 0.90; b = 0.82; }
      else if (k <= 8) { r = g = b = 0.05; }
      else { r = g = b = 0.95; }
    } else {
      if (k <= 1) r = g = b = 0.05;
      if ((k === 7 || k === 8) && c > 0.5 && !(M.gBody && z < M.g0 - 1e-4)) r = g = b = 0.045;
      if (pil && (k === 7 || k === 8) && c > 0.3) r = g = b = 0.03;
      if (M.livery === 'police') {
        const blk = k <= 2 || ((z > seams[0] + 0.001 || z < seams[2] - 0.001) && (k <= 7 || c < 0.3));
        if (blk) { r = Math.min(r, 0.035); g = Math.min(g, 0.035); b = Math.min(b, 0.038); }
      }
    }
    rgb[0] = r; rgb[1] = g; rgb[2] = b;
  };
  for (let si = 0; si < NS; si++) {
    const z = Z[si]; sec(z, S); cs[si] = S.c; halfRing(S, half);
    const f = inset(Math.min(z - z0, L - z)), fy = 1 - (1 - f) * 0.55, yc = (S.yb + S.top) / 2;
    const pil = isPillar(z);
    for (let k = 0; k < 12; k++) {
      const x = half[k * 2] * f, y = yc + (half[k * 2 + 1] - yc) * fy;
      R[si * 24 + k * 2] = x; R[si * 24 + k * 2 + 1] = y;
      vcol(z, k, S.c, pil);
      const zn = k >= 9 && S.c >= 0.95 && rgb[0] > 0.5 && !M.livery ? 1 : 0;
      const put = (j, xx) => { const o = (si * RN + j) * 3; pos[o] = xx; pos[o + 1] = y; pos[o + 2] = z - hl; col[o] = rgb[0]; col[o + 1] = rgb[1]; col[o + 2] = rgb[2]; zone[si * RN + j] = zn; };
      put(k, x);
      if (k >= 1 && k <= 10) put(22 - k, -x);
    }
  }
  const body = [], glass = [];
  for (let si = 0; si < NS - 1; si++) {
    const cA = (cs[si] + cs[si + 1]) / 2, zm = (Z[si] + Z[si + 1]) / 2;
    for (let j = 0; j < RN; j++) {
      const k = j <= 10 ? j : 21 - j;
      let isG = false;
      if (k === 7) isG = cA > 0.5 && !isPillar(zm) && !(M.g0 && zm < M.g0);
      else if (k === 9 || k === 10) isG = cA > 0.035 && cA < 0.965;
      const a = si * RN + j, b = si * RN + (j + 1) % RN, c = (si + 1) * RN + (j + 1) % RN, d = (si + 1) * RN + j;
      (isG ? glass : body).push(a, b, c, a, c, d);
    }
  }
  // end caps (separate vertices → crisp edges)
  for (let e = 0; e < 2; e++) {
    const si = e === 0 ? 0 : NS - 1, base = NS * RN + e * (RN + 1);
    let cy = 0; for (let j = 0; j < RN; j++) cy += pos[(si * RN + j) * 3 + 1]; cy /= RN;
    const ctr = base * 3, src5 = (si * RN + 5) * 3;
    pos[ctr] = 0; pos[ctr + 1] = cy; pos[ctr + 2] = Z[si] - hl;
    col[ctr] = col[src5]; col[ctr + 1] = col[src5 + 1]; col[ctr + 2] = col[src5 + 2];
    for (let j = 0; j < RN; j++) {
      const s3 = (si * RN + j) * 3, d3 = (base + 1 + j) * 3;
      for (let q = 0; q < 3; q++) { pos[d3 + q] = pos[s3 + q]; col[d3 + q] = col[s3 + q]; }
      const a = base + 1 + j, b = base + 1 + (j + 1) % RN;
      if (e === 0) body.push(base, b, a); else body.push(base, a, b);
    }
  }
  const full = new THREE.BufferGeometry();
  full.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  full.setAttribute('color', new THREE.BufferAttribute(col, 3));
  full.setIndex([...body, ...glass]); full.computeVertexNormals();
  const mk = (idx) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', full.attributes.position); g.setAttribute('normal', full.attributes.normal); g.setAttribute('color', full.attributes.color); g.setIndex(idx); return g; };

  // ── surface queries (loft z: metres from the rear bumper; returned points are model space)
  const tmp = new Float32Array(24);
  const ringAt = z => {
    let lo = 0, hi = NS - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Z[m] <= z) lo = m; else hi = m; }
    const t = clamp((z - Z[lo]) / Math.max(1e-6, Z[hi] - Z[lo]), 0, 1);
    for (let q = 0; q < 24; q++) tmp[q] = R[lo * 24 + q] + (R[hi * 24 + q] - R[lo * 24 + q]) * t;
    return tmp;
  };
  /** Half-width of the shell at (z, y); -1 when y misses the section. */
  const xAt = (z, y) => {
    const r = ringAt(z); let best = -1;
    for (let k = 0; k < 11; k++) {
      const ya = r[k * 2 + 1], yb = r[k * 2 + 3];
      if ((ya - y) * (yb - y) <= 0 && ya !== yb) { const x = r[k * 2] + (r[k * 2 + 2] - r[k * 2]) * (y - ya) / (yb - ya); if (x > best) best = x; }
    }
    return best;
  };
  const archTop = s.wr + Ra + 0.02;
  const span = (y, front) => y > archTop ? Math.min(0.9, (L - z0) * 0.3) : Math.max(0.04, (front ? M.fo : axR - z0) - Ra - 0.015);
  const zEnd = (x, y, front, sp) => {
    let a = front ? L - sp : z0 + sp, b = front ? L : z0;
    if (!(xAt(a, y) >= x)) return NaN;
    if (xAt(b, y) >= x) return b;
    for (let i = 0; i < 18; i++) { const m = (a + b) * 0.5; if (xAt(m, y) >= x) a = m; else b = m; }
    return (a + b) * 0.5;
  };
  const d1 = (f0, fm, fp, e) => (isNaN(fm) && isNaN(fp)) ? 0 : isNaN(fp) ? (f0 - fm) / e : isNaN(fm) ? (fp - f0) / e : (fp - fm) / (2 * e);
  /** Point + outward normal on the nose (front) or tail, hit by a ray along ∓z through (x, y). */
  const endPt = (x, y, front, P, N) => {
    const ax = Math.abs(x), sx = x < 0 ? -1 : 1, sp = span(y, front);
    const reach = Math.max(0, xAt(front ? L - sp : z0 + sp, y) - 0.004), cx = Math.min(ax, reach);
    let z = zEnd(cx, y, front, sp);
    if (isNaN(z)) { P.set(sx * cx, y, (front ? L : z0) - hl); N.set(0, 0, front ? 1 : -1); return; }
    const e = 0.008;
    const gx = clamp(d1(z, cx > e ? zEnd(cx - e, y, front, sp) : NaN, cx + e <= reach ? zEnd(cx + e, y, front, sp) : NaN, e), -25, 25);
    const gy = clamp(d1(z, zEnd(cx, y - e, front, sp), zEnd(cx, y + e, front, sp), e), -25, 25);
    if (front) N.set(-gx * sx, -gy, 1); else N.set(gx * sx, gy, -1);
    N.normalize(); P.set(sx * cx, y, z - hl);
  };
  /** Point + outward normal on the flank of side sd (±1) at (z, y). */
  const sidePt = (sd, z, y, P, N) => {
    const x = Math.max(0, xAt(z, y)), e = 0.008;
    const gy = d1(x, xAt(z, y - e) < 0 ? NaN : xAt(z, y - e), xAt(z, y + e) < 0 ? NaN : xAt(z, y + e), e);
    const gz = d1(x, xAt(z - e, y) < 0 ? NaN : xAt(z - e, y), xAt(z + e, y) < 0 ? NaN : xAt(z + e, y), e);
    N.set(1, -clamp(gy, -25, 25), -clamp(gz, -25, 25)).normalize(); N.x *= sd;
    P.set(sd * x, y, z - hl);
  };
  const P = new THREE.Vector3(), N = new THREE.Vector3(), Pa = new THREE.Vector3(), Pb = new THREE.Vector3(), Na = new THREE.Vector3();
  /** Grid patch laid on the shell, `off` metres proud. q = 8 numbers: corners (u0v0, u1v0, u0v1, u1v1) as (a, y) pairs, where a is
   * x for the ends and loft z for the flanks. where: 'F' nose, 'R' tail, or ±1 for a flank. mirror: also the -x copy. */
  const patch = (where, q, nu, nv, off, mirror = false) => {
    const sides = mirror ? [1, -1] : [1], p = [], n = [], uv = [], idx = [];
    for (const sd of sides) {
      const base = p.length / 3;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const u = i / nu, v = j / nv;
        const a = lerp(lerp(q[0], q[2], u), lerp(q[4], q[6], u), v), y = lerp(lerp(q[1], q[3], u), lerp(q[5], q[7], u), v);
        if (where === 'F' || where === 'R') endPt(a * sd, y, where === 'F', P, N); else sidePt(where * sd, a, y, P, N);
        P.addScaledVector(N, off); p.push(P.x, P.y, P.z); n.push(N.x, N.y, N.z); uv.push(sd > 0 ? u : 1 - u, v);
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
        for (const [t0, t1, t2] of [[a, b, c], [a, c, d]]) {
          Pa.set(p[t1 * 3] - p[t0 * 3], p[t1 * 3 + 1] - p[t0 * 3 + 1], p[t1 * 3 + 2] - p[t0 * 3 + 2]);
          Pb.set(p[t2 * 3] - p[t0 * 3], p[t2 * 3 + 1] - p[t0 * 3 + 1], p[t2 * 3 + 2] - p[t0 * 3 + 2]);
          Na.set(n[t0 * 3] + n[t1 * 3] + n[t2 * 3], n[t0 * 3 + 1] + n[t1 * 3 + 1] + n[t2 * 3 + 1], n[t0 * 3 + 2] + n[t1 * 3 + 2] + n[t2 * 3 + 2]);
          if (Pa.cross(Pb).dot(Na) < 0) idx.push(t0, t2, t1); else idx.push(t0, t1, t2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };
  const centre = (where, a, y, out, nrm) => { if (where === 'F' || where === 'R') endPt(a, y, where === 'F', out, nrm); else sidePt(where, a, y, out, nrm); return out; };
  return { body: mk(body), glass: mk(glass).toNonIndexed(), zone, surf: { xAt, patch, centre } };
}

/** Non-lamp part: drop uvs, paint one vertex colour. */
function part(g, c) { g.deleteAttribute('uv'); return tint(g, c); }
/** Lamp part: uvs into an atlas region, vertex colour, lamp channel (0 head,1 tail/brake,2 reverse,3 ind L,4 ind R,5 beacon A,6 beacon B,7 sign). */
function lampPart(g, c, ch, rect = LAT.white) {
  const uv = g.attributes.uv, [u0, v0, u1, v1] = rectUV(rect);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  tint(g, c);
  g.setAttribute('lampCh', new THREE.BufferAttribute(new Float32Array(uv.count).fill(ch), 1));
  return g;
}
const C_HEAD = 0xfff4e2, C_TAIL = 0xff0603, C_AMBER = 0xff8c14, C_REV = 0xf4f6ff, C_BEACON = 0xff1a10;

function buildType(type) {
  if (VEHICLE_SPECS[type].bike) return buildBike(type);
  const s = VEHICLE_SPECS[type], M = MODELS[type], L = s.len, hl = L / 2, hw = s.wid / 2, z0 = M.z0 || 0;
  const sec = makeSection(M, s), S = {};
  const Z = z => z - hl;
  const axF = L - M.fo, axR = axF - s.wb, Ra = s.wr + 0.065;
  const loft = buildLoft(type, M, s, sec);
  const bodyParts = [loft.body], glassParts = [loft.glass], trim = [], detail = [], lamps = [];
  const glow = { head: [], tail: [], indF: [], indB: [], rev: [], beacon: [], sign: null, stop: null };
  const plates = [], exh = [];
  // helpers to find the glasshouse along the length
  const zWhereC = (cv, fromFront) => {
    if (fromFront) { for (let z = L; z > z0; z -= 0.01) if (sec(z, S).c >= cv) return z; return L * 0.6; }
    for (let z = z0; z < L; z += 0.01) if (sec(z, S).c >= cv) return z; return L * 0.4;
  };
  const zTopFront = (y) => { for (let z = L; z > z0; z -= 0.005) if (sec(z, S).top >= y) return z; return L * 0.6; };
  const F = { ...sec(L - 0.002, {}) }, R = { ...sec(z0 + 0.002, {}) };
  const capF = F.w * 0.86, capR = R.w * 0.86, zF = Z(L), zR = Z(z0);

  // ── wheel well liners
  for (const a of (M.bed ? [axF] : [axF, axR])) {
    const g = new THREE.CylinderGeometry(Ra - 0.008, Ra - 0.008, 2 * hw - 0.1, 16, 1, true, 0, Math.PI);
    g.rotateZ(Math.PI / 2); g.translate(0, s.wr, Z(a)); trim.push(part(g, 0x060606));
  }
  const FA = FACE[type], sf = loft.surf, PP = new THREE.Vector3(), NN = new THREE.Vector3();
  if (!FA) { // vans, kei truck, bus: upright faces, box lamps on the flat ends
    // ── front end
    const headY = M.headY ?? (F.belt - 0.03 - M.headH / 2), headX = capF - 0.06 - M.headW / 2;
    for (const sd of [1, -1]) {
      const x = sd * headX;
      trim.push(part(boxAt(M.headW + 0.035, M.headH + 0.035, 0.03, x, headY, zF - 0.008), 0x15171a));
      lamps.push(lampPart(boxAt(M.headW, M.headH, 0.03, x, headY, zF + 0.004), C_HEAD, 0));
      lamps.push(lampPart(boxAt(M.headW * 0.34, M.headH * 0.55, 0.012, x - sd * M.headW * 0.22, headY, zF + 0.022), 0xffffff, 0));
      glow.head.push(new THREE.Vector3(x, headY, zF + 0.06));
      const ix = sd * (headX + M.headW / 2 - 0.05), iy = headY - M.headH / 2 - 0.035;
      lamps.push(lampPart(boxAt(0.1, 0.04, 0.03, ix, iy, zF + 0.002), C_AMBER, sd > 0 ? 3 : 4));
      glow.indF.push(new THREE.Vector3(ix, iy, zF + 0.05));
      // side repeater on the front fender
      const rz = L - 0.62; sec(rz, S);
      lamps.push(lampPart(boxAt(0.012, 0.024, 0.065, sd * (S.w + 0.004), S.belt - 0.13, Z(rz)), C_AMBER, sd > 0 ? 3 : 4));
    }
    if (!M.noGrille) {
      const gw = 2 * (headX - M.headW / 2) - 0.08;
      if (gw > 0.2) {
        trim.push(part(boxAt(gw, M.headH + 0.03, 0.04, 0, headY - 0.005, zF - 0.005), 0x08090a));
        trim.push(part(boxAt(gw, 0.016, 0.045, 0, headY + M.headH / 2 + 0.008, zF - 0.002), 0x9a9ea4));
        for (let i = 0; i < 3; i++) trim.push(part(boxAt(gw - 0.02, 0.008, 0.04, 0, headY - M.headH / 2 + 0.02 + i * (M.headH / 3), zF - 0.001), 0x2a2c30));
      }
    }
    const ybF = F.yb;
    trim.push(part(boxAt(capF * 1.55, 0.085, 0.04, 0, ybF + 0.1, zF - 0.008), 0x0a0b0c));
    trim.push(part(boxAt(capF * 1.8, 0.03, 0.05, 0, ybF + 0.025, zF - 0.02), 0x0b0c0d));
    const plateFY = type === 'bus' ? 0.6 : ybF + 0.26;
    plates.push({ x: 0, y: plateFY, z: zF + 0.012, ry: 0, s: 0.33, kind: 0 });
    // ── rear end
    if (M.tail === 'wide') {
      const ty = R.belt - 0.06 - M.tailH / 2, tx = capR - 0.05 - M.tailW / 2;
      for (const sd of [1, -1]) {
        const x = sd * tx;
        trim.push(part(boxAt(M.tailW + 0.03, M.tailH + 0.03, 0.03, x, ty, zR + 0.008), 0x120808));
        lamps.push(lampPart(boxAt(M.tailW, M.tailH, 0.03, x, ty, zR - 0.004), C_TAIL, 1));
        // lens depth: a brighter inner element proud of the outer lens + a thin dark divider
        lamps.push(lampPart(boxAt(M.tailW * 0.56, M.tailH * 0.42, 0.012, x + sd * M.tailW * 0.13, ty, zR - 0.024), 0xff1206, 1));
        trim.push(part(boxAt(0.012, M.tailH, 0.012, x - sd * M.tailW * 0.2, ty, zR - 0.021), 0x1a0606));
        glow.tail.push(new THREE.Vector3(x, ty, zR - 0.05));
        const ax = sd * (tx - M.tailW / 2 - 0.07);
        lamps.push(lampPart(boxAt(0.11, M.tailH * 0.8, 0.03, ax, ty, zR - 0.003), C_AMBER, sd > 0 ? 3 : 4));
        glow.indB.push(new THREE.Vector3(ax, ty, zR - 0.05));
        const rx = sd * (tx - M.tailW / 2 - 0.17);
        lamps.push(lampPart(boxAt(0.08, M.tailH * 0.7, 0.03, rx, ty, zR - 0.003), C_REV, 2));
        glow.rev.push(new THREE.Vector3(rx, ty, zR - 0.05));
      }
      const gw = 2 * (tx - M.tailW / 2 - 0.23);
      if (gw > 0.1) trim.push(part(boxAt(gw, 0.024, 0.03, 0, ty + M.tailH / 2 - 0.012, zR - 0.004), 0xa0a4aa));
      plates.push({ x: 0, y: ty - 0.24, z: zR - 0.012, ry: Math.PI, s: 0.33, kind: 0 });
    } else if (M.tail === 'tall') {
      const ty = type === 'bus' ? 1.0 : R.belt + 0.02, tx = capR - 0.08, th = type === 'bus' ? 0.4 : 0.32;
      for (const sd of [1, -1]) {
        const x = sd * tx;
        trim.push(part(boxAt(0.15, th + 0.03, 0.03, x, ty, zR + 0.008), 0x120808));
        lamps.push(lampPart(boxAt(0.12, th, 0.03, x, ty, zR - 0.004), C_TAIL, 1));
        glow.tail.push(new THREE.Vector3(x, ty, zR - 0.05));
        lamps.push(lampPart(boxAt(0.12, 0.08, 0.03, x, ty - th / 2 - 0.07, zR - 0.004), C_AMBER, sd > 0 ? 3 : 4));
        glow.indB.push(new THREE.Vector3(x, ty - th / 2 - 0.07, zR - 0.05));
        lamps.push(lampPart(boxAt(0.12, 0.07, 0.03, x, ty - th / 2 - 0.16, zR - 0.004), C_REV, 2));
        glow.rev.push(new THREE.Vector3(x, ty - th / 2 - 0.16, zR - 0.05));
      }
      plates.push({ x: 0, y: type === 'bus' ? 0.72 : R.belt - 0.3, z: zR - 0.012, ry: Math.PI, s: 0.33, kind: 0 });
    } else { // kei truck: lamps on the rear cross member under the tailgate
      for (const sd of [1, -1]) {
        const x = sd * 0.6;
        trim.push(part(boxAt(0.16, 0.26, 0.05, x, 0.5, Z(0.05)), 0x101010));
        lamps.push(lampPart(boxAt(0.12, 0.1, 0.03, x, 0.56, Z(0.02)), C_TAIL, 1));
        glow.tail.push(new THREE.Vector3(x, 0.56, Z(0) - 0.04));
        lamps.push(lampPart(boxAt(0.12, 0.06, 0.03, x, 0.47, Z(0.02)), C_AMBER, sd > 0 ? 3 : 4));
        glow.indB.push(new THREE.Vector3(x, 0.47, Z(0) - 0.04));
        lamps.push(lampPart(boxAt(0.12, 0.05, 0.03, x, 0.405, Z(0.02)), C_REV, 2));
        glow.rev.push(new THREE.Vector3(x, 0.405, Z(0) - 0.04));
      }
      plates.push({ x: 0, y: 0.47, z: Z(0.0) - 0.012, ry: Math.PI, s: 0.33, kind: 0 });
    }
    if (M.tail !== 'truck') {
      trim.push(part(boxAt(capR * 1.6, 0.08, 0.04, 0, R.yb + 0.075, zR + 0.006), 0x0a0b0c));
      // exhaust (right side, under the bumper)
      if (type !== 'bus') { const ex = new THREE.CylinderGeometry(0.035, 0.035, 0.12, 10); ex.rotateX(Math.PI / 2); ex.translate(-capR * 0.55, R.yb + 0.05, zR - 0.01); detail.push(part(ex, 0x55585c)); exh.push(new THREE.Vector3(-capR * 0.55, R.yb + 0.05, zR - 0.08)); }
    }
    if (type === 'kei' || type === 'van' || type === 'bus') {
      lamps.push(lampPart(boxAt(0.3, 0.03, 0.02, 0, R.top - 0.07, zR - 0.006), C_TAIL, 1));
      glow.stop = new THREE.Vector3(0, R.top - 0.07, zR - 0.05);
    }
    // ── rear glass on flat backs
    if (M.rearGlass) {
      const [y0, y1, gx] = M.rearGlass;
      const g = new THREE.PlaneGeometry(gx * 2, y1 - y0); g.rotateY(Math.PI); g.translate(0, (y0 + y1) / 2, zR - 0.006);
      glassParts.push(part(g, 0xffffff).toNonIndexed());
    }
  } else buildFace();
  // Passenger cars: lamps, grille, intakes and plates laid onto the rounded nose and tail (see FACE).
  function buildFace() {
    const Q = (a0, a1, y0, y1, y0o = y0, y1o = y1) => [a0, y0, a1, y0o, a0, y1, a1, y1o];
    const fS = sec(L - 0.15, {}), rS = sec(z0 + 0.15, {});
    const bF = fS.belt, ybF = fS.yb, bR = rS.belt, ybR = rS.yb;
    // front
    const [hi, ho, hh, hd] = FA.head, hT = bF - (FA.hTop ?? 0.035), hB = hT - hh;
    trim.push(part(sf.patch('F', Q(hi - 0.016, ho + 0.012, hB + hd * 0.3 - 0.016, hB - 0.016, hT - hd + 0.014, hT + 0.014), 5, 2, 0.003, true), 0x0b0c0f));
    lamps.push(lampPart(sf.patch('F', Q(hi, ho, hB + hd * 0.3, hB, hT - hd, hT), 5, 2, 0.007, true), C_HEAD, 0));
    const pj = Math.min(0.12, (ho - hi) * 0.28), pm = (hB + hT - hd * 0.6) / 2;
    for (const o of (ho - hi > 0.4 ? [0.035, 0.05 + pj] : [0.035])) {
      lamps.push(lampPart(sf.patch('F', Q(hi + o, hi + o + pj, pm - hh * 0.26, pm - hh * 0.26, pm + hh * 0.26, pm + hh * 0.26), 2, 1, 0.011, true), 0xffffff, 0));
    }
    lamps.push(lampPart(sf.patch('F', Q(hi + 0.02, ho - 0.02, hB + hd * 0.3 + 0.008, hB + 0.008, hB + hd * 0.3 + 0.02, hB + 0.02), 5, 1, 0.011, true), 0xffffff, 0));
    if (type !== 'taxi') {
      lamps.push(lampPart(sf.patch('F', Q(hi + 0.012, ho - 0.008, hT - hd - 0.004, hT - 0.004, hT - hd + 0.012, hT + 0.009), 5, 1, 0.012, true), 0xeef4ff, 7));
      if (type === 'hatch' || type === 'suv' || type === 'sport') // L-shaped DRL: a short vertical leg at the outer end
        lamps.push(lampPart(sf.patch('F', Q(ho - 0.03, ho - 0.012, hB + 0.004, hB + 0.004, hT - 0.004, hT - 0.004), 1, 2, 0.012, true), 0xeef4ff, 7));
    }
    sf.centre('F', (hi + ho) / 2, (hB + hT) / 2, PP, NN);
    for (const sd of [1, -1]) glow.head.push(new THREE.Vector3(sd * PP.x, PP.y, PP.z).addScaledVector(NN.set(sd * NN.x, NN.y, NN.z), 0.06));
    const iy0 = hB - 0.052, iy1 = hB - 0.022;
    for (const sd of [1, -1]) {
      const g = sf.patch('F', Q(ho - 0.2, ho - 0.02, iy0, iy1), 3, 1, 0.007);
      if (sd < 0) g.scale(-1, 1, 1);
      if (sd < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
      lamps.push(lampPart(g, C_AMBER, sd > 0 ? 3 : 4));
      sf.centre('F', sd * (ho - 0.11), (iy0 + iy1) / 2, PP, NN); glow.indF.push(PP.clone().addScaledVector(NN, 0.05));
    }
    if (FA.grille) {
      const g = FA.grille;
      trim.push(part(sf.patch('F', Q(-g, g, hB - 0.02, hT - 0.012), 6, 2, 0.004), 0x07080a));
      trim.push(part(sf.patch('F', Q(-g, g, hT - 0.03, hT - 0.016), 6, 1, 0.007), 0xa0a4aa));
      for (let i = 1; i <= 2; i++) { const y = hB - 0.02 + (hT - hB - 0.01) * i / 3; trim.push(part(sf.patch('F', Q(-g + 0.01, g - 0.01, y - 0.005, y + 0.005), 6, 1, 0.006), 0x2a2c30)); }
    }
    trim.push(part(sf.patch('F', Q(-(ho - 0.05), ho - 0.05, hT + 0.02, hT + 0.028), 8, 1, 0.003), 0x050506));
    const pcF = Math.max(ybF + 0.14, hB - 0.15);
    trim.push(part(sf.patch('F', Q(-0.19, 0.19, pcF - 0.097, pcF + 0.097), 2, 1, 0.004), 0x0b0c0d));
    sf.centre('F', 0, pcF, PP, NN);
    plates.push({ x: 0, y: pcF, z: PP.z + 0.012, ry: 0, s: 0.33, kind: 0 });
    const it = Math.min(pcF - 0.12, ybF + 0.17), ib = ybF + 0.045;
    if (it - ib > 0.03) trim.push(part(sf.patch('F', Q(-FA.intake, FA.intake, ib, it), 6, 1, 0.004), 0x060708));
    if (type === 'hatch') {   // hot-hatch face: red pin-stripe through the grille, fog lamps in the lower intake corners
      trim.push(part(sf.patch('F', Q(-hi + 0.02, hi - 0.02, hB + 0.004, hB + 0.016), 8, 1, 0.009), 0xd0141c));
      if (it - ib > 0.05) for (const sd of [1, -1]) {
        const g = sf.patch('F', Q(FA.intake - 0.16, FA.intake - 0.05, ib + 0.012, it - 0.012), 2, 1, 0.008);
        if (sd < 0) { g.scale(-1, 1, 1); const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
        lamps.push(lampPart(g, 0xfff6e8, 0));
      }
    }
    if (FA.vents) trim.push(part(sf.patch('F', Q(0.3, 0.74, ybF + 0.05, ybF + 0.05, hB - 0.04, hB - 0.07), 4, 1, 0.004, true), 0x060708));
    // rear
    let tailC, ambC = [], revC;
    if (FA.tail === 'tall') {
      const xo = hw - 0.03, xi = xo - 0.12, yr0 = bR - 0.16, yr1 = bR + 0.06;
      trim.push(part(sf.patch('R', Q(xi - 0.012, xo + 0.012, yr0 - 0.2, yr1 + 0.012), 2, 5, 0.003, true), 0x120808));
      lamps.push(lampPart(sf.patch('R', Q(xi, xo, yr0, yr1), 2, 3, 0.007, true), C_TAIL, 1));
      lamps.push(lampPart(sf.patch('R', Q(xi + 0.02, xo - 0.02, yr0 + 0.05, yr1 - 0.04), 1, 2, 0.011, true), 0xff1206, 1));
      tailC = [(xi + xo) / 2, (yr0 + yr1) / 2]; ambC = [xi, xo, yr0 - 0.085, yr0 - 0.01]; revC = [xi, xo, yr0 - 0.165, yr0 - 0.095];
    } else {
      const [ti, to, th] = FA.tail, tT = bR - (FA.tTop ?? 0.05), tB = tT - th;
      trim.push(part(sf.patch('R', Q(ti - 0.012, to + 0.012, tB - 0.012, tT + 0.012), 5, 2, 0.003, true), 0x120808));
      lamps.push(lampPart(sf.patch('R', Q(ti + 0.19, to, tB, tT), 4, 2, 0.007, true), C_TAIL, 1));
      lamps.push(lampPart(sf.patch('R', Q(ti + 0.23, to - 0.05, tB + th * 0.29, tT - th * 0.29), 3, 1, 0.011, true), 0xff1206, 1));
      if (type === 'hatch' || type === 'suv' || type === 'supercar') {   // full-width light strip across the tailgate
        trim.push(part(sf.patch('R', Q(-(ti - 0.02), ti - 0.02, tB + th * 0.3, tT - th * 0.3), 6, 1, 0.004), 0x1a0404));
        lamps.push(lampPart(sf.patch('R', Q(-(ti - 0.03), ti - 0.03, tB + th * 0.42, tT - th * 0.42), 6, 1, 0.008), C_TAIL, 1));
      } else trim.push(part(sf.patch('R', Q(-(ti - 0.03), ti - 0.03, tB + th * 0.35, tT - th * 0.35), 4, 1, 0.004), 0x2a0806));
      // lens detail: two dark ribs across each cluster between the outer lens and the bright inner element
      for (const f of [0.22, 0.78]) trim.push(part(sf.patch('R', Q(ti + 0.19, to - 0.01, tB + th * f - 0.004, tB + th * f + 0.004), 4, 1, 0.009, true), 0x2a0605));
      tailC = [(ti + 0.19 + to) / 2, (tB + tT) / 2]; ambC = [ti + 0.085, ti + 0.185, tB, tT]; revC = [ti, ti + 0.08, tB, tT];
    }
    sf.centre('R', tailC[0], tailC[1], PP, NN);
    for (const sd of [1, -1]) glow.tail.push(new THREE.Vector3(sd * PP.x, PP.y, PP.z).addScaledVector(NN.set(sd * NN.x, NN.y, NN.z), 0.05));
    for (const sd of [1, -1]) {
      const g = sf.patch('R', Q(ambC[0], ambC[1], ambC[2], ambC[3]), 1, 1, 0.007);
      if (sd < 0) { g.scale(-1, 1, 1); const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
      lamps.push(lampPart(g, C_AMBER, sd > 0 ? 3 : 4));
      sf.centre('R', sd * (ambC[0] + ambC[1]) / 2, (ambC[2] + ambC[3]) / 2, PP, NN); glow.indB.push(PP.clone().addScaledVector(NN, 0.05));
    }
    lamps.push(lampPart(sf.patch('R', Q(revC[0], revC[1], revC[2], revC[3]), 1, 1, 0.007, true), C_REV, 2));
    sf.centre('R', (revC[0] + revC[1]) / 2, (revC[2] + revC[3]) / 2, PP, NN);
    for (const sd of [1, -1]) glow.rev.push(new THREE.Vector3(sd * PP.x, PP.y, PP.z).addScaledVector(NN.set(sd * NN.x, NN.y, NN.z), 0.05));
    if (type === 'kei') {
      const ys = R.top - 0.07;
      lamps.push(lampPart(sf.patch('R', Q(-0.15, 0.15, ys - 0.016, ys + 0.016), 3, 1, 0.008), C_TAIL, 1));
      sf.centre('R', 0, ys, PP, NN); glow.stop = PP.clone().addScaledVector(NN, 0.05);
    }
    const pcR = FA.tail === 'tall' ? Math.max(ybR + 0.2, bR - 0.4) : Math.max(ybR + 0.14, bR - (FA.tTop ?? 0.05) - FA.tail[2] - 0.13);
    trim.push(part(sf.patch('R', Q(-0.19, 0.19, pcR - 0.097, pcR + 0.097), 2, 1, 0.004), 0x0b0c0d));
    trim.push(part(sf.patch('R', Q(-0.13, 0.13, pcR + 0.1, pcR + 0.112), 2, 1, 0.006), 0xa0a4aa));
    sf.centre('R', 0, pcR, PP, NN);
    plates.push({ x: 0, y: pcR, z: PP.z - 0.012, ry: Math.PI, s: 0.33, kind: 0 });
    const dw = type === 'sport' || type === 'supercar' ? 0.62 : 0.5;
    trim.push(part(sf.patch('R', Q(-dw, dw, ybR + 0.03, ybR + 0.085), 6, 1, 0.004), 0x0a0b0c));
    sf.centre('R', -0.42, ybR + 0.04, PP, NN);
    const big = type === 'hatch' ? 0.045 : 0.034;
    const ex = new THREE.CylinderGeometry(big, big, 0.14, 12); ex.rotateX(Math.PI / 2); ex.translate(-0.42, ybR + 0.035, PP.z - 0.02); detail.push(part(ex, 0x55585c));
    exh.push(new THREE.Vector3(-0.42, ybR + 0.035, PP.z - 0.1));
    if (type === 'supercar' || type === 'hatch') { const ex2 = ex.clone(); ex2.translate(0.84, 0, 0); detail.push(part(ex2, 0x55585c)); exh.push(new THREE.Vector3(0.42, ybR + 0.035, PP.z - 0.1)); }
  }
  // ── wing mirrors (body colour), door shut lines, handles, side repeaters, wheel-arch lips
  const zA = zWhereC(0.03, true), zMir = zA - 0.14; sec(zMir, S);
  const mirY = S.belt + 0.1, mirW = S.w;
  if (type === 'taxi') { // classic fender mirrors
    const fz = L - 0.48; sec(fz, S);
    for (const sd of [1, -1]) {
      detail.push(part(boxAt(0.015, 0.16, 0.015, sd * (S.w - 0.17), S.belt + 0.08, Z(fz)), 0x111214));
      detail.push(part(boxAt(0.1, 0.075, 0.05, sd * (S.w - 0.15), S.belt + 0.17, Z(fz)), 0x0c0d0e));
    }
  } else if (type === 'bus') {
    for (const sd of [1, -1]) {
      detail.push(part(boxAt(0.04, 0.04, 0.5, sd * (hw + 0.1), 2.55, zF - 0.1), 0x111214));
      detail.push(part(boxAt(0.05, 0.45, 0.2, sd * (hw + 0.12), 2.25, zF + 0.12), 0x0c0d0e));
    }
  } else {
    const big = type === 'van' || type === 'keitruck';
    for (const sd of [1, -1]) {
      detail.push(part(boxAt(0.1, 0.03, 0.05, sd * (mirW + 0.03), mirY - 0.025, Z(zMir)), 0x0b0c0d));
      const h = new THREE.SphereGeometry(1, 7, 5); h.scale(big ? 0.1 : 0.088, big ? 0.075 : 0.056, 0.05);
      h.translate(sd * (mirW + 0.11), mirY + 0.012, Z(zMir) - 0.01); bodyParts.push(part(h, 0xf2f2f2));
      const mg = new THREE.PlaneGeometry(big ? 0.15 : 0.13, big ? 0.1 : 0.075); mg.rotateY(Math.PI);
      mg.translate(sd * (mirW + 0.11), mirY + 0.012, Z(zMir) - 0.044); detail.push(part(mg, 0x1a2026));
    }
  }
  {
    const Qs = (z0_, z1_, y0, y1) => [z0_, y0, z1_, y0, z0_, y1, z1_, y1];
    for (let i = 0; i < (M.seams || []).length; i++) {
      const sz = M.seams[i]; sec(sz, S);
      if (S.belt - S.yb < 0.12) continue;
      trim.push(part(sf.patch(1, Qs(sz - 0.005, sz + 0.005, S.yb + 0.05, S.belt - 0.008), 1, 3, 0.003, true), 0x040405));
      if (i === 0) continue;
      const hz = sz + 0.13; sec(hz, S);
      trim.push(part(sf.patch(1, Qs(hz - 0.075, hz + 0.075, S.belt - 0.092, S.belt - 0.058), 1, 1, 0.003, true), 0x141518));
      detail.push(part(sf.patch(1, Qs(hz - 0.062, hz + 0.062, S.belt - 0.084, S.belt - 0.066), 1, 1, 0.008, true), 0x8c9096));
    }
    if (FA) {
      const rz = L - 0.62; sec(rz, S);
      for (const sd of [1, -1]) lamps.push(lampPart(sf.patch(sd, Qs(rz - 0.035, rz + 0.035, S.belt - 0.142, S.belt - 0.118), 1, 1, 0.005), C_AMBER, sd > 0 ? 3 : 4));
      for (const a of [axF, axR]) {
        sec(a, S);
        if (s.wr + Ra + 0.045 > S.belt - 0.03) continue; // no room above the wheel for a lip (low sports noses)
        for (const sd of [1, -1]) {
          const g = new THREE.TorusGeometry(Ra + 0.022, 0.02, 4, 9, Math.PI); g.rotateY(-Math.PI / 2);
          g.translate(sd * (S.w - 0.012), s.wr, Z(a)); bodyParts.push(part(g, 0xe6e6e6));
        }
      }
    }
  }
  if (type !== 'bus') {
    sec(zA, S);
    for (const wx of [-0.27, 0.22]) detail.push(part(boxAt(0.55, 0.014, 0.022, wx, S.belt + S.crown + 0.03, Z(zA) - 0.03, 0.06), 0x060606));
  }
  // ── type specials
  const zRoofF = zWhereC(0.98, true), zRoofR = zWhereC(0.98, false), zRoofM = (zRoofF + zRoofR) / 2;
  if (M.bar) { // police light bar + antenna
    sec(zRoofM, S); const ty = S.top + 0.016;
    trim.push(part(boxAt(s.wid * 0.7, 0.05, 0.3, 0, ty + 0.025, Z(zRoofM)), 0x16171a));
    for (const sd of [1, -1]) {
      lamps.push(lampPart(boxAt(s.wid * 0.31, 0.105, 0.26, sd * s.wid * 0.18, ty + 0.1, Z(zRoofM)), C_BEACON, sd > 0 ? 5 : 6));
      glow.beacon.push(new THREE.Vector3(sd * s.wid * 0.2, ty + 0.11, Z(zRoofM)));
    }
    trim.push(part(boxAt(0.07, 0.1, 0.27, 0, ty + 0.1, Z(zRoofM)), 0xd8d8d8));
    sec(zRoofR + 0.1, S);
    detail.push(part(boxAt(0.012, 0.32, 0.012, -0.25, S.top + 0.17, Z(zRoofR + 0.1)), 0x101010));
    const dz = (M.seams[0] + M.seams[1]) / 2; sec(dz, S);
    for (const sd of [1, -1]) plates.push({ x: sd * (S.w + 0.008), y: (S.yb + S.belt) / 2 + 0.06, z: Z(dz), ry: sd * Math.PI / 2, s: 0.9, kind: 1 });
  }
  if (M.spoiler) { // hot hatch roof spoiler over the hatch glass, body colour, with a dark under-lip
    sec(zRoofR, S); const ty = S.top - 0.005, zs = Z(zRoofR) - 0.1;
    const sp = boxAt(S.rw * 1.9, 0.035, 0.26, 0, ty, zs); sp.rotateX(0); bodyParts.push(part(sp, 0xffffff));
    for (const sd of [1, -1]) bodyParts.push(part(boxAt(0.03, 0.08, 0.24, sd * S.rw * 0.93, ty - 0.03, zs), 0xffffff));
    trim.push(part(boxAt(S.rw * 1.84, 0.012, 0.2, 0, ty - 0.024, zs - 0.01), 0x08090a));
    // gloss-black lower diffuser + side skirts
    trim.push(part(boxAt(1.1, 0.05, 0.12, 0, R.yb + 0.02, zR + 0.05), 0x0a0b0c));
    for (const sd of [1, -1]) { sec(s.len * 0.5, S); trim.push(part(boxAt(0.04, 0.06, s.wb - 0.9, sd * (S.w - 0.01), S.yb + 0.02, Z(axR + s.wb / 2)), 0x0b0c0d)); }
  }
  if (FA) {
    // high-mount stop lamp at the top of the rear glass (kei has its own)
    if (type !== 'kei') {
      const zs = zWhereC(0.9, false); sec(zs, S);
      const yS = M.spoiler ? S.top - 0.03 : S.top - 0.022, zS = M.spoiler ? Z(zRoofR) - 0.2 : Z(zs) - 0.012;
      trim.push(part(boxAt(0.3, 0.032, 0.03, 0, yS, zS + 0.006), 0x120606));
      lamps.push(lampPart(boxAt(0.26, 0.018, 0.03, 0, yS, zS - 0.002), C_TAIL, 1));
      glow.stop = new THREE.Vector3(0, yS, zS - 0.04);
    }
    // shark-fin antenna on the roof, just ahead of the rear glass
    if (type !== 'police' && type !== 'taxi') { sec(zRoofR + 0.16, S); trim.push(part(blob(0.032, 0.04, 0.1, 0, S.top + 0.02, Z(zRoofR + 0.16), 0.15, 8, 5), 0x0c0d0f)); }
    // rear wiper on the upright hatches
    if (type === 'hatch' || type === 'suv' || type === 'kei') {
      const zw = zWhereC(0.4, false); sec(zw, S);
      detail.push(part(boxAt(0.42, 0.012, 0.016, 0.06, S.top - 0.01, Z(zw) - 0.022, 0), 0x060606));
      detail.push(part(boxAt(0.04, 0.03, 0.03, -0.15, S.top - 0.012, Z(zw) - 0.02), 0x060606));
    }
    // fuel flap: shut-line outline + body-colour door on the left rear quarter
    {
      const fz = axR + Ra + 0.12; sec(fz, S); const fy = S.belt - 0.1;
      if (fy - 0.07 > S.yb + 0.08) {
        const Qs = (a0, a1, y0, y1) => [a0, y0, a1, y0, a0, y1, a1, y1];
        trim.push(part(sf.patch(-1, Qs(fz - 0.075, fz + 0.075, fy - 0.06, fy + 0.06), 1, 1, 0.003), 0x050506));
        bodyParts.push(part(sf.patch(-1, Qs(fz - 0.068, fz + 0.068, fy - 0.053, fy + 0.053), 1, 1, 0.005), 0xffffff));
      }
    }
  }
  if (type === 'sport') { // rear wing on two stalks
    const zw = z0 + 0.2; sec(zw, S); const yw = S.belt + 0.13;
    const blade = boxAt(1.5, 0.028, 0.24, 0, yw, Z(zw)); blade.rotateX(0); bodyParts.push(part(blade, 0xffffff));
    trim.push(part(boxAt(1.46, 0.012, 0.05, 0, yw + 0.016, Z(zw) - 0.1), 0x0a0a0b));
    for (const sd of [1, -1]) {
      trim.push(part(boxAt(0.03, 0.13, 0.07, sd * 0.48, yw - 0.07, Z(zw) + 0.02), 0x0c0d0e));
      trim.push(part(boxAt(0.012, 0.09, 0.28, sd * 0.756, yw + 0.01, Z(zw)), 0x0c0d0e));
    }
  }
  if (type === 'supercar') { // ducktail lip + louvred engine cover
    const zw = z0 + 0.12; sec(zw, S);
    bodyParts.push(part(boxAt(1.42, 0.03, 0.2, 0, S.belt + 0.02, Z(zw)), 0xffffff));
    for (let i = 0; i < 5; i++) { const zl = z0 + 0.55 + i * 0.12; sec(zl, S); trim.push(part(boxAt(0.8, 0.012, 0.05, 0, S.top + 0.004, Z(zl)), 0x060708)); }
  }
  if (M.rails) { // SUV roof rails
    const zf = zRoofF - 0.15, zr = zRoofR + 0.1, zm = (zf + zr) / 2; sec(zm, S); const ty = S.top + 0.05;
    for (const sd of [1, -1]) {
      trim.push(part(boxAt(0.035, 0.03, zf - zr, sd * (S.rw - 0.1), ty, Z(zm)), 0x1a1b1e));
      for (const zz of [zf - 0.05, zr + 0.05]) { sec(zz, S); trim.push(part(boxAt(0.04, 0.06, 0.08, sd * (S.rw - 0.1), S.top + 0.02, Z(zz)), 0x1a1b1e)); }
    }
    sec(s.len * 0.5, S);
    for (const sd of [1, -1]) trim.push(part(boxAt(0.05, 0.12, s.wb - 0.85, sd * (S.w - 0.005), S.yb + 0.05, Z(axR + s.wb / 2)), 0x101113));
  }
  if (M.andon) { // roof lamp, 空車 sign, door lettering
    const az = zRoofF - 0.32; sec(az, S); const ty = S.top + 0.016;
    trim.push(part(boxAt(0.5, 0.025, 0.22, 0, ty + 0.012, Z(az)), 0x111214));
    lamps.push(lampPart(boxAt(0.44, 0.15, 0.16, 0, ty + 0.1, Z(az)), 0xffffff, 7, LAT.andon));
    glow.sign = new THREE.Vector3(0, ty + 0.1, Z(az));
    const za = zWhereC(0.07, true), zb = zWhereC(0.3, true), ya = sec(za, S).top, yb2 = sec(zb, S).top;
    const run = za - zb, rise = yb2 - ya, th = Math.atan2(run, rise), len = Math.hypot(run, rise);
    const g = new THREE.PlaneGeometry(0.22, Math.min(0.1, len)); g.rotateX(-th);
    g.translate(0.33, (ya + yb2) / 2 + 0.014 * Math.sin(th), Z((za + zb) / 2) + 0.016 * Math.cos(th));
    lamps.push(lampPart(g, 0xffffff, 7, LAT.kusha));
    const dz = (M.seams[0] + M.seams[1]) / 2; sec(dz, S);
    for (const sd of [1, -1]) plates.push({ x: sd * (S.w + 0.008), y: (S.yb + S.belt) / 2 + 0.07, z: Z(dz), ry: sd * Math.PI / 2, s: 0.72, kind: 2 });
    sec(zRoofR + 0.05, S);
    detail.push(part(boxAt(0.01, 0.22, 0.01, -0.3, S.top + 0.12, Z(zRoofR + 0.05)), 0x101010));
  }
  if (M.dest) { // bus destination LED sign + side lettering
    const za = zTopFront(2.62), zb = zTopFront(2.9), run = za - zb, rise = 0.28, th = Math.atan2(run, rise);
    const g = new THREE.PlaneGeometry(1.75, 0.27); g.rotateX(-th); g.translate(0, 2.76, Z((za + zb) / 2) + 0.012);
    lamps.push(lampPart(g, 0xffffff, 7, LAT.dest));
    trim.push(part(boxAt(2.1, 1.0, 0.06, 0, 0.78, zF - 0.01), 0x0d0e10));
    for (const sd of [1, -1]) plates.push({ x: sd * (hw + 0.01), y: 0.8, z: Z(5.6), ry: sd * Math.PI / 2, s: 1.45, kind: 4 });
    for (const sd of [1, -1]) plates.push({ x: sd * (hw + 0.01), y: 0.8, z: Z(2.6), ry: sd * Math.PI / 2, s: 1.2, kind: 2 });
    for (let i = 0; i < 6; i++) lamps.push(lampPart(boxAt(0.012, 0.035, 0.07, (i % 2 ? 1 : -1) * (hw + 0.004), 0.62, Z(2.0 + Math.floor(i / 2) * 2.6)), C_AMBER, i % 2 ? 4 : 3));
  }
  if (M.bed) { // kei truck open bed
    bodyParts.push(part(boxAt(1.42, 0.06, 1.95, 0, 0.69, Z(0.99)), 0xb8b8b8));
    for (const sd of [1, -1]) {
      bodyParts.push(part(boxAt(0.035, 0.3, 1.97, sd * 0.718, 0.87, Z(0.995)), 0xffffff));
      bodyParts.push(part(boxAt(0.05, 0.02, 1.97, sd * 0.718, 1.03, Z(0.995)), 0xe0e0e0));
      bodyParts.push(part(boxAt(0.03, 0.14, 1.4, sd * 0.72, 0.6, Z(1.15)), 0xffffff));
      trim.push(part(boxAt(0.08, 0.14, 2.05, sd * 0.42, 0.42, Z(1.08)), 0x0b0b0c));
      trim.push(part(boxAt(0.04, 0.64, 0.04, sd * 0.68, 1.34, Z(1.955)), 0x1a1b1d));
      trim.push(part(boxAt(0.22, 0.24, 0.012, sd * 0.6, 0.3, Z(axR - 0.4)), 0x050505));
      const rl = new THREE.CylinderGeometry(Ra - 0.01, Ra - 0.01, 0.3, 14, 1, true, 0, Math.PI);
      rl.rotateZ(Math.PI / 2); rl.translate(sd * 0.58, s.wr, Z(axR)); trim.push(part(rl, 0x060606));
    }
    bodyParts.push(part(boxAt(1.47, 0.3, 0.035, 0, 0.87, Z(0.0175)), 0xffffff));
    for (const y of [1.1, 1.3, 1.5, 1.64]) trim.push(part(boxAt(1.36, 0.028, 0.03, 0, y, Z(1.955)), 0x1a1b1d));
    trim.push(part(boxAt(1.3, 0.1, 0.08, 0, 0.47, Z(0.06)), 0x0b0b0c));
    trim.push(part(boxAt(1.2, 0.2, 1.7, 0, 0.36, Z(1.0)), 0x08080a));
    // load: stacked produce crates (yellow / blue), cabbages, a folded tarp and a rope at the headboard
    const crates = [[-0.36, 0.45, 0xd9a816], [0.34, 0.45, 0x2b5aa6], [-0.36, 1.0, 0x2b5aa6], [0.34, 1.05, 0xd9a816], [0.0, 1.55, 0xd9a816]];
    for (const [cx, cz, cc] of crates) {
      trim.push(part(boxAt(0.54, 0.3, 0.42, cx, 0.875, Z(cz)), cc));
      trim.push(part(boxAt(0.5, 0.04, 0.44, cx, 0.86, Z(cz)), 0x141414));        // hand-hold slots read as a dark band
      for (const [ox, oz] of [[-0.13, -0.1], [0.12, -0.08], [-0.1, 0.11], [0.13, 0.1]]) trim.push(part(blob(0.095, 0.08, 0.095, cx + ox, 1.06, Z(cz + oz), 0, 7, 5), 0x6f9a3c));
    }
    trim.push(part(boxAt(1.3, 0.12, 0.3, 0, 0.785, Z(1.75)), 0x2d4a33));
    trim.push(part(boxAt(1.32, 0.02, 0.02, 0, 0.85, Z(1.6)), 0xc9b98a));
  }
  if (type === 'van') { sec(2.15, S); for (const sd of [1, -1]) plates.push({ x: sd * (S.w + 0.006), y: 0.68, z: Z(2.15), ry: sd * Math.PI / 2, s: 1.1, kind: 3 }); }
  // ── cabin interior (seen faintly through the tinted glass): tub, dash, seats + headrests, steering wheel (RHD)
  {
    const zc1 = zWhereC(0.5, true), zc0 = Math.max(z0 + 0.04, zWhereC(0.5, false)), zm = (zc0 + zc1) / 2;
    sec(zm, S); const bl = S.belt - 0.012, iw = 2 * (S.w - 0.07), yf = Math.max(S.yb + 0.08, 0.32);
    const ic = 0x1c1d20, seat = type === 'taxi' ? 0x2a2c33 : 0x18191b;
    trim.push(part(boxAt(iw, bl - yf, zc1 - zc0, 0, (bl + yf) / 2, Z(zm)), 0x101113));
    if (type !== 'bus') {
      const zd = zc1 - 0.16; sec(zd, S);
      trim.push(part(boxAt(iw, 0.1, 0.34, 0, S.belt + 0.02, Z(zd)), 0x0d0e10));
      const sx = -hw * 0.46, swz = zd - 0.3, sw = new THREE.TorusGeometry(0.17, 0.02, 4, 12);
      sw.rotateX(-0.45); sw.translate(sx, S.belt + 0.1, Z(swz)); trim.push(part(sw, 0x0a0a0b));
      const zs1 = Math.min(axR + 0.55 * s.wb, zd - 0.75), seats = [[zs1, false]];
      const zs2 = axR + 0.22 * s.wb;
      if (!M.bed && type !== 'sport' && type !== 'supercar' && zs1 - zs2 > 0.55 && zs2 > zc0 - 0.1) seats.push([zs2, true]);
      for (const [zs, bench] of seats) {
        sec(zs, S); const yb0 = S.belt - 0.35;
        for (const sd of (bench ? [0] : [1, -1])) {
          const w = bench ? iw - 0.16 : 0.48, x = sd * hw * 0.46;
          const g = boxAt(w, 0.5, 0.12, 0, 0.25, 0); g.rotateX(-0.2); g.translate(x, yb0, Z(zs)); trim.push(part(g, seat));
          for (const hx of (bench ? [-0.42, 0.42] : [0])) { const h = boxAt(0.24, 0.16, 0.1, x + hx * (iw / 2 - 0.1), yb0 + 0.6, Z(zs - 0.1)); trim.push(part(h, ic)); }
        }
      }
    }
  }
  // ── wheels
  const tw =hw - 0.035 - s.wr * 0.31;
  const wheels = [];
  const fin = type === 'sport' ? 0.045 : 0;   // the coupe's nose tapers in plan: tuck the front wheels into their arches
  for (const [az, front] of [[axF, true], [axR, false]]) for (const sd of [1, -1]) wheels.push({ x: sd * (tw - (front ? fin : 0)), y: s.wr, z: Z(az), front, side: sd });
  // ── engine (smoke source)
  const eng = type === 'bus' ? new THREE.Vector3(0, 1.3, zR + 0.8) : new THREE.Vector3(0, F.belt + 0.05, zF - Math.min(0.75, (L - zA) * 0.5));
  if (type === 'supercar') eng.set(0, R.belt + 0.05, zR + 0.9);
  // ── assemble
  const bodyG = mergeGeos(bodyParts), zn = new Float32Array(bodyG.attributes.position.count);
  zn.set(loft.zone.subarray(0, Math.min(loft.zone.length, zn.length))); bodyG.setAttribute('aZone', new THREE.BufferAttribute(zn, 1));
  const geo = {
    body: bodyG, glass: mergeGeos(glassParts), trim: mergeGeos(trim),
    detail: mergeGeos(detail.length ? detail : [part(boxAt(0.001, 0.001, 0.001, 0, -1, 0), 0)]),
    lamp: mergeGeos(lamps),
  };
  const plateM = plates.map(p => { const m = new THREE.Matrix4(); m.compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.ry, 0)), new THREE.Vector3(p.s, p.s, p.s)); return { m, kind: p.kind }; });
  return { type, geo, wheels, plates: plateM, glow, eng, exh, track: tw * 2, rim: new THREE.Color(RIM_COL[type] || 0xc0c0c0),
    pool: { front: hl + 5.2, rear: -hl - 1.0 }, surf: sf, hl, M };
}

// ───────────────────────── bikes (sport bike, delivery scooter, police bike) ─────────────────────────
// Same render slots as the cars (body = paint, glass, trim, lamp, detail) + a built-in rider mesh drawn only for AI riders.
const _bq = new THREE.Quaternion(), _bv = new THREE.Vector3(), _bu = new THREE.Vector3(0, 1, 0);
/** Cylinder from point a to point b (arrays [x,y,z]). */
function cylAB(r0, r1, a, b, seg = 8) {
  _bv.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = _bv.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg);
  _bq.setFromUnitVectors(_bu, _bv.normalize()); g.applyQuaternion(_bq);
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return g;
}
/** Ellipsoid (sx, sy, sz radii), tilted rx about X (+ = nose down), at (x, y, z). */
function blob(sx, sy, sz, x, y, z, rx = 0, w = 12, h = 7) {
  const g = new THREE.SphereGeometry(1, w, h); g.scale(sx, sy, sz); if (rx) g.rotateX(rx); g.translate(x, y, z); return g;
}
function bxr(w, h, d, x, y, z, rx = 0) { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); return g; }
/** Helmeted rider: hip, shoulder, head, hand, knee, foot points (right side +x mirrored). */
function riderGeo(R, suit, accent, helmet, visor) {
  const P = [];
  const rz = (g, c) => { const z = c === suit ? 1 : 0; part(g, z ? 0xd8d8d8 : c); g.setAttribute('aZone', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(z), 1)); return g; };
  const lim = (r0, r1, a, b, c) => P.push(rz(cylAB(r0, r1, a, b, 7), c));
  P.push(rz(blob(0.17, 0.1, 0.13, 0, R.hip[1], R.hip[2], 0, 10, 6), suit));                              // pelvis
  const tl = [0, R.sh[1], R.sh[2]];
  P.push(rz(cylAB(0.15, 0.17, [0, R.hip[1] + 0.03, R.hip[2]], tl, 9), suit));                               // torso
  P.push(rz(blob(0.2, 0.09, 0.11, 0, R.sh[1] - 0.02, R.sh[2], 0, 10, 6), suit));                             // shoulders
  P.push(rz(cylAB(0.05, 0.05, tl, [0, R.head[1] - 0.12, R.head[2]], 6), 0x2a2420));                         // neck
  P.push(rz(blob(0.135, 0.14, 0.15, 0, R.head[1], R.head[2], 0, 11, 8), helmet));                            // helmet
  P.push(rz(blob(0.118, 0.07, 0.085, 0, R.head[1] + 0.01, R.head[2] + 0.075, 0, 10, 5), visor));             // visor
  for (const sd of [1, -1]) {
    const sh = [sd * 0.19, R.sh[1] - 0.03, R.sh[2]], hd = [sd * R.hand[0], R.hand[1], R.hand[2]];
    const el = [sd * (R.hand[0] * 0.75 + 0.07), (sh[1] + hd[1]) / 2 - 0.06, (sh[2] + hd[2]) / 2 - 0.02];
    lim(0.055, 0.05, sh, el, suit); lim(0.048, 0.042, el, hd, suit);
    P.push(rz(blob(0.045, 0.04, 0.055, hd[0], hd[1], hd[2], 0, 8, 5), 0x101012));                          // glove
    const hp = [sd * 0.11, R.hip[1], R.hip[2]], kn = [sd * R.knee[0], R.knee[1], R.knee[2]], ft = [sd * R.foot[0], R.foot[1], R.foot[2]];
    lim(0.08, 0.065, hp, kn, suit); lim(0.06, 0.05, kn, ft, accent);
    P.push(rz(bxr(0.1, 0.1, 0.24, ft[0], ft[1] - 0.02, ft[2] + 0.06), 0x0e0e10));                            // boot
  }
  return mergeGeos(P);
}
const BIKES = {
  bike: { // sport bike: tank, nose fairing, tail hump, gold forks, under-tail pipe
    rider: { hip: [0, 0.95, -0.27], sh: [0, 1.24, 0.06], head: [0, 1.35, 0.2], hand: [0.29, 0.99, 0.47], knee: [0.21, 0.82, 0.08], foot: [0.14, 0.45, -0.18] },
    riderCol: [0x16171b, 0x16171b, 0xe8e8ea, 0x0c0d10] },
  scooter: { // step-through scooter, leg shield, delivery top box
    rider: { hip: [0, 0.86, -0.3], sh: [0, 1.36, -0.22], head: [0, 1.55, -0.17], hand: [0.3, 1.05, 0.36], knee: [0.17, 0.88, 0.14], foot: [0.12, 0.36, 0.13] },
    riderCol: [0xd8611c, 0x2b3242, 0xf2f2f2, 0x14161a] },
  pbike: { // police motorbike: white fairing + panniers, red beacon pole, blue stripes
    rider: { hip: [0, 0.97, -0.3], sh: [0, 1.46, -0.17], head: [0, 1.64, -0.12], hand: [0.33, 1.1, 0.42], knee: [0.22, 0.9, 0.12], foot: [0.16, 0.46, -0.08] },
    riderCol: [0x23386a, 0x1a1c22, 0xf4f4f4, 0x101216] },
};
function buildBike(type) {
  const s = VEHICLE_SPECS[type], hl = s.len / 2, wr = s.wr, aF = s.wb / 2, aR = -s.wb / 2;
  const body = [], glass = [], trim = [], detail = [], lamps = [], plates = [], exh = [];
  const glow = { head: [], tail: [], indF: [], indB: [], rev: [], beacon: [], sign: null, stop: null };
  const P = (g, c) => part(g, c);
  const disc = (z) => { for (const sd of [1, -1]) { const d = new THREE.CylinderGeometry(wr * 0.55, wr * 0.55, 0.012, 18); d.rotateZ(Math.PI / 2); d.translate(sd * 0.075, wr, z); detail.push(P(d, 0x9a9da2)); } };
  const indic = (x, y, z, ch, front) => { lamps.push(lampPart(blob(0.028, 0.022, 0.035, x, y, z, 0, 8, 5), C_AMBER, ch)); (front ? glow.indF : glow.indB).push(new THREE.Vector3(x, y, z + (front ? 0.04 : -0.04))); };
  const mirror = (y, z, x) => { for (const sd of [1, -1]) { detail.push(P(cylAB(0.008, 0.008, [sd * (x - 0.08), y - 0.08, z - 0.03], [sd * x, y, z], 5), 0x101012)); detail.push(P(blob(0.055, 0.035, 0.02, sd * x, y, z, 0, 8, 5), 0x0c0d0e)); } };
  if (type === 'bike') {
    body.push(P(blob(0.19, 0.13, 0.3, 0, 0.93, 0.1, -0.12), 0xffffff));                    // tank
    body.push(P(blob(0.17, 0.19, 0.36, 0, 0.86, 0.5, 0.42), 0xffffff));                    // nose fairing
    body.push(P(blob(0.205, 0.19, 0.36, 0, 0.66, 0.36, 0.25), 0xffffff));                  // side fairing
    body.push(P(blob(0.12, 0.085, 0.42, 0, 0.98, -0.56, -0.3), 0xffffff));                 // tail hump
    body.push(P(blob(0.07, 0.03, 0.22, 0, wr * 2 + 0.05, aF - 0.02, 0.25), 0xffffff));     // front mudguard
    trim.push(P(blob(0.21, 0.04, 0.3, 0, 0.62, 0.34, 0.25), 0x0b0c0e));                    // fairing lower lip (dark split line)
    trim.push(P(blob(0.15, 0.07, 0.3, 0, 0.36, 0.1), 0x0d0e10));                           // belly pan
    glass.push(blob(0.13, 0.1, 0.17, 0, 1.03, 0.62, 0.75));                                  // screen
    trim.push(P(bxr(0.28, 0.3, 0.4, 0, 0.52, 0.04), 0x2a2b2e));                            // engine
    trim.push(P(bxr(0.3, 0.07, 0.26, 0, 0.7, 0.14), 0x3a3c40));
    for (const sd of [1, -1]) {
      trim.push(P(cylAB(0.032, 0.032, [sd * 0.11, 0.97, 0.5], [sd * 0.12, 0.6, -0.22]), 0x55585e));   // frame spars
      trim.push(P(cylAB(0.028, 0.026, [sd * 0.1, 0.48, -0.2], [sd * 0.085, wr, aR]), 0x2b2c2f));       // swingarm
      trim.push(P(cylAB(0.03, 0.025, [sd * 0.085, 0.99, 0.54], [sd * 0.085, wr, aF]), 0xc9a24a));      // forks
      trim.push(P(bxr(0.03, 0.02, 0.16, sd * 0.17, 0.43, -0.16), 0x9a9da2));                           // peg + hanger
    }
    trim.push(P(bxr(0.24, 0.04, 0.08, 0, 0.99, 0.54), 0x2a2b2e));
    trim.push(P(bxr(0.62, 0.024, 0.024, 0, 0.99, 0.48), 0x101012));                        // clip-ons
    trim.push(P(blob(0.135, 0.05, 0.25, 0, 0.86, -0.2, -0.06), 0x111113));                 // seat
    trim.push(P(cylAB(0.05, 0.062, [-0.12, 0.42, -0.08], [-0.13, 0.66, -0.66], 10), 0x8a8d92));  // exhaust
    trim.push(P(bxr(0.3, 0.2, 0.04, 0, 0.66, 0.5, -0.25), 0x141518));                      // radiator
    trim.push(P(bxr(0.12, 0.018, 0.24, 0, 0.75, -0.9, 0.55), 0x101012));                   // plate hanger
    exh.push(new THREE.Vector3(-0.13, 0.67, -0.72));
    for (const sd of [1, -1]) { lamps.push(lampPart(blob(0.05, 0.03, 0.025, sd * 0.055, 0.86, 0.855, 0.3, 10, 6), C_HEAD, 0)); }
    glow.head.push(new THREE.Vector3(0, 0.86, 0.9));
    lamps.push(lampPart(bxr(0.13, 0.035, 0.03, 0, 1.0, -0.97, -0.3), C_TAIL, 1)); glow.tail.push(new THREE.Vector3(0, 1.0, -1.01));
    indic(0.13, 0.82, 0.74, 3, true); indic(-0.13, 0.82, 0.74, 4, true); indic(0.11, 0.8, -0.95, 3, false); indic(-0.11, 0.8, -0.95, 4, false);
    plates.push({ x: 0, y: 0.7, z: -0.99, ry: Math.PI, s: 0.22, kind: 0 });
    mirror(1.06, 0.6, 0.24);
  } else if (type === 'scooter') {
    body.push(P(blob(0.2, 0.34, 0.1, 0, 0.66, 0.46, -0.18), 0xffffff));                    // leg shield
    body.push(P(blob(0.16, 0.24, 0.15, 0, 0.6, 0.58, -0.25), 0xffffff));                   // apron nose
    body.push(P(blob(0.21, 0.2, 0.48, 0, 0.6, -0.42), 0xffffff));                          // rear body
    body.push(P(blob(0.08, 0.035, 0.2, 0, wr * 2 + 0.05, aF, 0.2), 0xffffff));             // front mudguard
    body.push(P(blob(0.2, 0.07, 0.11, 0, 1.02, 0.42), 0xffffff));                          // handlebar cover
    trim.push(P(bxr(0.32, 0.05, 0.6, 0, 0.3, 0.02), 0x1a1b1e));                            // floorboard
    trim.push(P(bxr(0.3, 0.012, 0.56, 0, 0.33, 0.02), 0x0c0c0d));
    trim.push(P(blob(0.155, 0.06, 0.33, 0, 0.8, -0.3), 0x121214));                         // seat
    trim.push(P(cylAB(0.03, 0.03, [0, 1.0, 0.42], [0, wr, aF], 8), 0x2a2b2e));             // steering column / fork
    trim.push(P(bxr(0.64, 0.024, 0.024, 0, 1.04, 0.4), 0x101012));                         // bars
    trim.push(P(bxr(0.13, 0.17, 0.5, -0.09, 0.32, -0.46), 0x3a3b3e));                      // engine + swingarm unit
    trim.push(P(cylAB(0.04, 0.045, [0.12, 0.3, -0.35], [0.14, 0.38, -0.82], 9), 0x6a6d72)); // exhaust
    exh.push(new THREE.Vector3(0.14, 0.38, -0.86));
    // delivery top box on a rack
    trim.push(P(bxr(0.36, 0.02, 0.34, 0, 0.9, -0.64), 0x1a1b1e));
    trim.push(P(bxr(0.42, 0.34, 0.4, 0, 1.08, -0.64), 0xe9e5da));
    trim.push(P(bxr(0.425, 0.06, 0.405, 0, 1.12, -0.64), 0xc4282e));
    trim.push(P(bxr(0.43, 0.02, 0.41, 0, 1.25, -0.64), 0xb8b4aa));
    glass.push(bxr(0.34, 0.22, 0.012, 0, 1.17, 0.47, -0.32));                                // small screen
    lamps.push(lampPart(blob(0.07, 0.045, 0.03, 0, 1.01, 0.52, 0, 10, 6), C_HEAD, 0)); glow.head.push(new THREE.Vector3(0, 1.01, 0.56));
    lamps.push(lampPart(bxr(0.16, 0.05, 0.03, 0, 0.7, -0.9), C_TAIL, 1)); glow.tail.push(new THREE.Vector3(0, 0.7, -0.94));
    indic(0.17, 1.0, 0.46, 3, true); indic(-0.17, 1.0, 0.46, 4, true); indic(0.13, 0.7, -0.88, 3, false); indic(-0.13, 0.7, -0.88, 4, false);
    plates.push({ x: 0, y: 0.56, z: -0.93, ry: Math.PI, s: 0.2, kind: 0 });
    mirror(1.2, 0.38, 0.3);
  } else { // pbike
    body.push(P(blob(0.21, 0.14, 0.3, 0, 0.98, 0.08, -0.1), 0xffffff));                    // tank
    body.push(P(blob(0.3, 0.27, 0.3, 0, 0.9, 0.55, 0.25), 0xffffff));                      // fairing
    body.push(P(blob(0.16, 0.1, 0.36, 0, 0.95, -0.46, -0.15), 0xffffff));                  // tail
    body.push(P(blob(0.075, 0.032, 0.22, 0, wr * 2 + 0.05, aF, 0.25), 0xffffff));
    for (const sd of [1, -1]) {
      body.push(P(bxr(0.17, 0.3, 0.44, sd * 0.3, 0.72, -0.5), 0xffffff));                  // panniers
      trim.push(P(bxr(0.172, 0.05, 0.442, sd * 0.3, 0.74, -0.5), 0x1d3f8f));               // blue band
      trim.push(P(cylAB(0.022, 0.022, [sd * 0.2, 0.4, 0.42], [sd * 0.3, 0.72, 0.36], 6), 0xb8bcc2));   // crash bars
      trim.push(P(cylAB(0.03, 0.03, [sd * 0.1, 1.0, 0.56], [sd * 0.1, wr, aF]), 0xb8bcc2));            // forks
      trim.push(P(cylAB(0.03, 0.028, [sd * 0.1, 0.5, -0.2], [sd * 0.09, wr, aR]), 0x2b2c2f));
    }
    trim.push(P(bxr(0.66, 0.06, 0.04, 0, 0.83, 0.82), 0x1d3f8f));                          // fairing stripe
    trim.push(P(bxr(0.34, 0.32, 0.46, 0, 0.52, 0.04), 0x2a2b2e));                          // engine
    trim.push(P(bxr(0.44, 0.12, 0.18, 0, 0.5, 0.2), 0x55585e));                            // cylinders
    trim.push(P(blob(0.17, 0.06, 0.3, 0, 0.88, -0.24), 0x111113));                         // seat
    trim.push(P(bxr(0.7, 0.026, 0.026, 0, 1.08, 0.42), 0x101012));                         // bars
    trim.push(P(cylAB(0.05, 0.055, [0.14, 0.4, -0.05], [0.15, 0.5, -0.75], 10), 0x8a8d92));
    trim.push(P(cylAB(0.012, 0.012, [0, 0.98, -0.66], [0, 1.4, -0.7], 5), 0x18191b));       // beacon pole
    exh.push(new THREE.Vector3(0.15, 0.5, -0.8));
    glass.push(blob(0.22, 0.2, 0.06, 0, 1.24, 0.66, -0.35));                                 // tall screen
    lamps.push(lampPart(blob(0.085, 0.06, 0.03, 0, 0.92, 0.84, 0.25, 10, 6), C_HEAD, 0)); glow.head.push(new THREE.Vector3(0, 0.92, 0.88));
    lamps.push(lampPart(blob(0.06, 0.07, 0.06, 0, 1.45, -0.7, 0, 10, 7), C_BEACON, 5)); glow.beacon.push(new THREE.Vector3(0, 1.45, -0.7));
    for (const sd of [1, -1]) lamps.push(lampPart(blob(0.035, 0.03, 0.02, sd * 0.2, 1.0, 0.8, 0, 8, 5), C_BEACON, 6));
    glow.beacon.push(new THREE.Vector3(0, 1.0, 0.86));
    lamps.push(lampPart(bxr(0.16, 0.045, 0.03, 0, 0.9, -0.85), C_TAIL, 1)); glow.tail.push(new THREE.Vector3(0, 0.9, -0.88));
    indic(0.3, 0.92, -0.73, 3, false); indic(-0.3, 0.92, -0.73, 4, false); indic(0.25, 0.86, 0.72, 3, true); indic(-0.25, 0.86, 0.72, 4, true);
    plates.push({ x: 0, y: 0.68, z: -0.9, ry: Math.PI, s: 0.22, kind: 0 });
    mirror(1.18, 0.62, 0.36);
  }
  const B = BIKES[type], rc = B.riderCol;
  const bodyG = mergeGeos(body); bodyG.setAttribute('aZone', new THREE.BufferAttribute(new Float32Array(bodyG.attributes.position.count), 1));
  const geo = {
    body: bodyG, glass: mergeGeos(glass.map(g => part(g, 0xffffff))), trim: mergeGeos(trim), detail: mergeGeos(detail.length ? detail : [part(boxAt(0.001, 0.001, 0.001, 0, -1, 0), 0)]),
    lamp: mergeGeos(lamps), rider: riderGeo(B.rider, rc[0], rc[1], rc[2], rc[3]),
  };
  const plateM = plates.map(p => { const m = new THREE.Matrix4(); m.compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.ry, 0)), new THREE.Vector3(p.s, p.s, p.s)); return { m, kind: p.kind }; });
  const wheels = [{ x: 0, y: wr, z: aF, front: true, side: 1 }, { x: 0, y: wr, z: aR, front: false, side: 1 }];
  return { type, geo, wheels, plates: plateM, glow, eng: new THREE.Vector3(0, 0.6, 0.05), exh, track: 0, bike: true,
    rim: new THREE.Color(RIM_COL[type] || 0x303236), pool: { front: hl + 5.2, rear: -hl - 0.8 } };
}

// ───────────────────────── wheel geometry ─────────────────────────
function tyreGeo() {
  const pts = [[.62, -.3], [.8, -.325], [.93, -.30], [.99, -.22], [1.0, -.12], [1.0, .12], [.99, .22], [.93, .30], [.8, .325], [.62, .3]]
    .map(p => new THREE.Vector2(p[0], p[1]));
  const g = new THREE.LatheGeometry(pts, 24); g.rotateZ(-Math.PI / 2); g.deleteAttribute('uv');
  return g;
}
// Wheel designs (unit radius, +x = outer face). Each design is its own instanced mesh (a few global draw calls, not per car).
// five: twin 5-spoke · mesh: 10 thin spokes (sport) · star: 7 straight spokes (hatch) · six: chunky 6-spoke (SUV) ·
// steel: pressed steel + hub cap (kei, vans, taxi, bus) · tri: 3 split spokes (motorbikes) · scoot: 5 thin spokes (scooter)
const RIM_OF = { kei: 'steel', sedan: 'five', taxi: 'steel', sport: 'mesh', van: 'steel', keitruck: 'steel', police: 'five', bus: 'steel',
  supercar: 'mesh', hatch: 'star', suv: 'six', bike: 'tri', scooter: 'scoot', pbike: 'tri' };
const RIM_DESIGNS = ['five', 'mesh', 'star', 'six', 'steel', 'tri', 'scoot'];
const CAL_COL = { sport: 0xc8161c, supercar: 0xe0b020, hatch: 0xd0141c, police: 0x2a2c30, suv: 0x2a2c30, bike: 0xc9a24a, pbike: 0x9a9da2 };
function rimGeo(d) {
  const parts = [];
  const barrel = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 24, 1, true); barrel.rotateZ(Math.PI / 2); parts.push(part(barrel, 0x404246));
  const lipC = d === 'steel' ? 0xb4b7bb : d === 'mesh' ? 0x3a3c40 : 0xe0e2e6;
  const lip = new THREE.TorusGeometry(0.615, 0.03, 4, 24); lip.rotateY(Math.PI / 2); lip.translate(0.25, 0, 0); parts.push(part(lip, lipC));
  // brake disc with a darker drilled ring, seen between the spokes
  const disc = new THREE.CylinderGeometry(0.47, 0.47, 0.04, 22); disc.rotateZ(Math.PI / 2); disc.translate(-0.04, 0, 0); parts.push(part(disc, 0x77736e));
  const ring = new THREE.RingGeometry(0.3, 0.4, 22, 1); ring.rotateY(Math.PI / 2); ring.translate(-0.017, 0, 0); parts.push(part(ring, 0x3c3a37));
  const hat = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16); hat.rotateZ(Math.PI / 2); hat.translate(-0.01, 0, 0); parts.push(part(hat, 0x2c2a28));
  const spoke = (len, w, d0, a, c, x = 0.2, r0 = 0.14, tw = 0) => {
    const sp = new THREE.BoxGeometry(d0, len, w); sp.translate(0, r0 + len / 2, 0); if (tw) sp.rotateY(tw); sp.rotateX(a); sp.translate(x, 0, 0); parts.push(part(sp, c));
  };
  const face = 0xe4e6ea;
  if (d === 'five') for (let i = 0; i < 5; i++) for (const o of [-0.1, 0.1]) spoke(0.47, 0.07, 0.05, i * Math.PI * 2 / 5 + o, face, 0.2, 0.13);
  else if (d === 'mesh') for (let i = 0; i < 10; i++) { spoke(0.47, 0.045, 0.05, i * Math.PI / 5, 0x2e3034, 0.2, 0.13); spoke(0.2, 0.03, 0.03, i * Math.PI / 5 + Math.PI / 10, 0x4a4c50, 0.22, 0.38); }
  else if (d === 'star') for (let i = 0; i < 7; i++) { spoke(0.48, 0.075, 0.06, i * Math.PI * 2 / 7, 0x3c3e43, 0.2, 0.12); spoke(0.46, 0.02, 0.065, i * Math.PI * 2 / 7, 0xd8dadd, 0.205, 0.13); }
  else if (d === 'six') for (let i = 0; i < 6; i++) { spoke(0.48, 0.13, 0.07, i * Math.PI / 3, 0xb9bdc2, 0.2, 0.12); spoke(0.3, 0.035, 0.075, i * Math.PI / 3, 0x55585d, 0.205, 0.22); }
  else if (d === 'tri') for (let i = 0; i < 3; i++) for (const o of [-0.16, 0.16]) spoke(0.5, 0.06, 0.08, i * Math.PI * 2 / 3 + o, 0x2a2c30, 0, 0.1);
  else if (d === 'scoot') for (let i = 0; i < 5; i++) spoke(0.5, 0.06, 0.08, i * Math.PI * 2 / 5, 0xc4c7cb, 0, 0.1);
  if (d === 'steel') {   // pressed steel face with vent holes, chrome-free hub cap with 4 nuts
    const face2 = new THREE.CylinderGeometry(0.6, 0.6, 0.03, 24); face2.rotateZ(Math.PI / 2); face2.translate(0.17, 0, 0); parts.push(part(face2, 0x9ea2a7));
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, h = new THREE.CylinderGeometry(0.06, 0.06, 0.035, 8); h.rotateZ(Math.PI / 2); h.translate(0.172, Math.cos(a) * 0.42, Math.sin(a) * 0.42); parts.push(part(h, 0x16171a)); }
    const cap = new THREE.SphereGeometry(0.24, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2); cap.scale(1, 1, 1); cap.rotateZ(-Math.PI / 2); cap.scale(0.35, 1, 1); cap.translate(0.18, 0, 0); parts.push(part(cap, 0xc9ccd0));
  } else {
    const hub = new THREE.CylinderGeometry(0.13, 0.16, 0.08, 14); hub.rotateZ(Math.PI / 2); hub.translate(d === 'tri' || d === 'scoot' ? 0.02 : 0.21, 0, 0); parts.push(part(hub, d === 'mesh' ? 0x3a3c40 : 0xd8dade));
    if (d !== 'tri' && d !== 'scoot') for (let i = 0; i < 5; i++) { const n = new THREE.CylinderGeometry(0.022, 0.022, 0.05, 6); n.rotateZ(Math.PI / 2); const a = i * Math.PI * 2 / 5 + Math.PI / 5; n.translate(0.25, Math.cos(a) * 0.08, Math.sin(a) * 0.08); parts.push(part(n, 0x9a9ca0)); }
  }
  if (d === 'tri' || d === 'scoot') {   // motorbike: discs on the outside of both faces (bike rims are scaled 0.5 across)
    for (const x of [0.3, -0.3]) { const bd = new THREE.CylinderGeometry(0.5, 0.5, 0.03, 22, 1, true); bd.rotateZ(Math.PI / 2); bd.translate(x, 0, 0); parts.push(part(bd, 0x8f9297)); }
  }
  return mergeGeos(parts);
}
/** round 3.1: far wheel — the same tyre profile with 12 sides (unit wheel space, +x = outer face). */
function tyreFarGeo() {
  const pts = [[.62, -.3], [.93, -.31], [1.0, -.15], [1.0, .15], [.93, .31], [.62, .3]].map(p => new THREE.Vector2(p[0], p[1]));
  const g = new THREE.LatheGeometry(pts, 12); g.rotateZ(-Math.PI / 2); g.deleteAttribute('uv');
  return g;
}
/** round 3.1: far rim — a flat disc on the outer face (spokes + dark barrel average to ~70 % of the rim colour) and a
 * dark inner disc so the open lathe never shows daylight through the wheel. Coloured per instance (T.rim). */
function rimFarGeo() {
  const face = new THREE.CircleGeometry(0.63, 12); face.rotateY(Math.PI / 2); face.translate(0.2, 0, 0);
  const back = new THREE.CircleGeometry(0.63, 12); back.rotateY(-Math.PI / 2); back.translate(-0.25, 0, 0);
  return mergeGeos([part(face, 0xb4b4b4), part(back, 0x2a2b2e)]);
}
/** Brake caliper (does not spin): an arc block over the top of the disc, unit wheel space. */
function caliperGeo() {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 0.14, 8, 1, false, -0.42, 0.84); g.rotateZ(Math.PI / 2);
  const inner = new THREE.CylinderGeometry(0.3, 0.3, 0.14, 8, 1, false, -0.42, 0.84); inner.rotateZ(Math.PI / 2);
  const p = [part(g, 0xffffff), part(inner, 0xffffff), part(boxAt(0.14, 0.2, 0.05, 0, 0.4, 0.3), 0xffffff), part(boxAt(0.14, 0.2, 0.05, 0, 0.4, -0.3), 0xffffff)];
  const m = mergeGeos(p); m.translate(0.06, 0, 0); return m;
}

// ───────────────────────── materials ─────────────────────────
let ENVK = [];
const U = { off: { value: 0.3 }, offH: { value: 0.7 }, time: { value: 0 }, scale: { value: 800 }, fog: { value: 0 } };
function makeMaterials(lampTex, plateTex) {
  // envMap is bound explicitly in visuals() (scene.environment) so envMapIntensity is ours: the night env is dim and a
  // clearcoat car must still pick up the neon.
  MAT.paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.28, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 });
  MAT.paint.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute float aZone; attribute vec3 iTone; attribute float iFin; varying float vFin;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_COLOR
  vColor.xyz = mix(vColor.xyz, color.xyz * iTone, aZone);
#endif
  vFin = iFin;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vFin;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = vFin < 0.5 ? 0.1 : vFin < 1.5 ? 0.5 : 0.3;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor *= vFin < 0.5 ? 1.15 : 0.88;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { float fr = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0); fr *= fr;
    if (vFin > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.92, 1.16) + vec3(0.03, 0.008, 0.06), fr);
    else if (vFin > 0.5) diffuseColor.rgb *= mix(1.12, 0.5, fr); }`);
  };
  MAT.paint.customProgramCacheKey = () => 'yako-paint';
  // AI riders: jacket parts (aZone = 1) take the per-rider instance colour, helmet / boots keep their own
  MAT.rider = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.08, roughness: 0.62 });
  MAT.rider.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aZone;')
      .replace('#include <color_vertex>', `#include <color_vertex>
#if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )
  vColor.xyz = mix(color.xyz, color.xyz * instanceColor.xyz, aZone);
#endif`);
  };
  MAT.rider.customProgramCacheKey = () => 'yako-rider';
  // tinted glass: mostly reflection, a little see-through onto the cabin interior (seats, dash, wheel in the trim mesh)
  MAT.glass = new THREE.MeshStandardMaterial({ color: 0x0b1015, metalness: 0.35, roughness: 0.04, transparent: true, opacity: 0.84 });
  MAT.trim = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.25, roughness: 0.55, side: THREE.DoubleSide });
  MAT.lamp = new THREE.MeshBasicMaterial({ map: lampTex, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  MAT.lamp.onBeforeCompile = (sh) => {
    sh.uniforms.uOff = U.off; sh.uniforms.uOffH = U.offH;
    // unlit level: white lenses (head / reverse) read as pale clear glass by day, the coloured ones as dark tinted glass
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute float lampCh; attribute vec4 iLampA; attribute vec4 iLampB; varying float vLampI; varying float vLampO; uniform float uOff; uniform float uOffH;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ float c = lampCh; vLampI = c < 0.5 ? iLampA.x : c < 1.5 ? iLampA.y : c < 2.5 ? iLampA.z : c < 3.5 ? iLampA.w : c < 4.5 ? iLampB.x : c < 5.5 ? iLampB.y : c < 6.5 ? iLampB.z : iLampB.w;
  vLampO = (c < 0.5 || (c > 1.5 && c < 2.5)) ? uOffH : uOff; }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vLampI; varying float vLampO;`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * ( vLampO + vLampI ), opacity );');
  };
  MAT.lamp.customProgramCacheKey = () => 'yako-lamp';
  MAT.tyre = new THREE.MeshStandardMaterial({ color: 0x202124, roughness: 0.82, metalness: 0 });
  MAT.rim = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.75, roughness: 0.22, side: THREE.DoubleSide });
  MAT.plate = new THREE.MeshStandardMaterial({ map: plateTex, emissive: 0xffffff, emissiveMap: plateTex, emissiveIntensity: 0.3, roughness: 0.45, metalness: 0.1, alphaTest: 0.5 });
  MAT.plate.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 iCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vMapUv = vMapUv * vec2(0.25, 0.0625) + iCell;
#ifdef USE_EMISSIVEMAP
vEmissiveMapUv = vMapUv;
#endif`);
  };
  MAT.plate.customProgramCacheKey = () => 'yako-plate';
  ENVK = [[MAT.paint, 1.4, 3.2], [MAT.glass, 1.8, 4.2], [MAT.rim, 1.5, 3.4], [MAT.trim, 1.0, 2.0]];
}

// ───────────────────────── points (glows, smoke, flames) ─────────────────────────
function pointsMaterial(map, additive) {
  return new THREE.ShaderMaterial({
    uniforms: { uMap: { value: map }, uScale: U.scale, uFog: U.fog },
    vertexShader: `attribute vec4 aCol; attribute float aSize; uniform float uScale; uniform float uFog; varying vec4 vCol;
void main(){ vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
 float d = max(-mvPosition.z, 0.2); float ps = aSize * uScale / d; float a = aCol.a * exp(-uFog * uFog * d * d);
 if (ps < 2.0) { a *= ps / 2.0; ps = 2.0; } gl_PointSize = min(ps, 600.0); vCol = vec4(aCol.rgb, a); }`,
    fragmentShader: `uniform sampler2D uMap; varying vec4 vCol;
void main(){ vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vCol.rgb * t.rgb, vCol.a * t.a);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`,
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}
class Points {
  constructor(max, map, additive, sim) {
    this.max = max; this.n = 0; this.sim = sim;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    if (sim) {
      this.vel = new Float32Array(max * 3); this.age = new Float32Array(max); this.life = new Float32Array(max);
      this.s0 = new Float32Array(max); this.s1 = new Float32Array(max); this.rgba = new Float32Array(max * 4); this.drag = new Float32Array(max);
    }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aCol', this.aCol); g.setAttribute('aSize', this.aSize);
    g.setDrawRange(0, 0);
    this.obj = new THREE.Points(g, pointsMaterial(map, additive));
    this.obj.frustumCulled = false; this.obj.layers.set(LAYER.FX); this.obj.renderOrder = additive ? 3 : 2;
    G.scene.add(this.obj);
  }
  add(x, y, z, size, r, g, b, a = 1) {
    if (this.n >= this.max) return;
    const i = this.n++, i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z; this.size[i] = size;
    this.col[i4] = r; this.col[i4 + 1] = g; this.col[i4 + 2] = b; this.col[i4 + 3] = a;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, drag = 1.2) {
    if (this.n >= this.max) return;
    const i = this.n; this.add(x, y, z, s0, r, g, b, 0);
    const i3 = i * 3, i4 = i * 4;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz; this.age[i] = 0; this.life[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.rgba[i4] = r; this.rgba[i4 + 1] = g; this.rgba[i4 + 2] = b; this.rgba[i4 + 3] = a; this.drag[i] = drag;
  }
  step(dt) {
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); i--; continue; }
      const i3 = i * 3, i4 = i * 4, t = this.age[i] / this.life[i], k = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= k; this.vel[i3 + 2] *= k; this.vel[i3 + 1] = this.vel[i3 + 1] * k + 0.25 * dt;
      this.pos[i3] += this.vel[i3] * dt; this.pos[i3 + 1] += this.vel[i3 + 1] * dt; this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      const fade = Math.min(1, t * 8) * (1 - t) * (1 - t);
      this.col[i4] = this.rgba[i4]; this.col[i4 + 1] = this.rgba[i4 + 1]; this.col[i4 + 2] = this.rgba[i4 + 2]; this.col[i4 + 3] = this.rgba[i4 + 3] * fade;
    }
  }
  kill(i) {
    const j = --this.n; if (i === j) return;
    for (let q = 0; q < 3; q++) { this.pos[i * 3 + q] = this.pos[j * 3 + q]; this.vel[i * 3 + q] = this.vel[j * 3 + q]; }
    for (let q = 0; q < 4; q++) { this.col[i * 4 + q] = this.col[j * 4 + q]; this.rgba[i * 4 + q] = this.rgba[j * 4 + q]; }
    this.size[i] = this.size[j]; this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.s0[i] = this.s0[j]; this.s1[i] = this.s1[j]; this.drag[i] = this.drag[j];
  }
  flush() {
    this.obj.geometry.setDrawRange(0, this.n);
    this.obj.visible = this.n > 0;
    if (this.n > 0) { this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aSize.needsUpdate = true; }
  }
}

// ───────────────────────── skid marks (ring buffer of quads on the road) ─────────────────────────
class Skids {
  constructor(max) {
    this.max = max; this.head = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 12); this.birth = new Float32Array(max * 4).fill(-1e6); this.str = new Float32Array(max * 4);
    const side = new Float32Array(max * 4), idx = new Uint32Array(max * 6);
    for (let q = 0; q < max; q++) {
      side[q * 4] = 0; side[q * 4 + 1] = 1; side[q * 4 + 2] = 0; side[q * 4 + 3] = 1;
      const b = q * 4; idx.set([b, b + 2, b + 1, b + 1, b + 2, b + 3], q * 6);
    }
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aBirth = new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage);
    this.aStr = new THREE.BufferAttribute(this.str, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aBirth', this.aBirth); g.setAttribute('aStr', this.aStr);
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: U.time },
      vertexShader: `attribute float aBirth; attribute float aStr; attribute float aSide; uniform float uTime; varying float vA; varying float vS;
void main(){ float age = uTime - aBirth; vA = aStr * clamp(1.0 - (age - 30.0) / 20.0, 0.0, 1.0); vS = aSide;
 gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vA; varying float vS;
void main(){ float e = abs(vS * 2.0 - 1.0); float a = vA * (1.0 - e * e * e * e) * 0.78; gl_FragColor = vec4(0.012, 0.012, 0.014, a); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.layers.set(LAYER.FX); this.mesh.renderOrder = 1;
    G.scene.add(this.mesh); this.dirty = false;
  }
  /** Extend wheel wi of vehicle v to (x,z) with strength 0..1. */
  add(v, wi, x, y, z, strength) {
    const st = v._sk, o = wi * 4;
    if (!v._skOn[wi]) { st[o] = x; st[o + 1] = z; st[o + 2] = 0; st[o + 3] = 0; v._skOn[wi] = 1; return; }
    const dx = x - st[o], dz = z - st[o + 1], d2 = dx * dx + dz * dz;
    if (d2 < 0.16) return;
    if (d2 > 9) { st[o] = x; st[o + 1] = z; st[o + 2] = 0; st[o + 3] = 0; return; }
    const d = Math.sqrt(d2), HW = 0.1, px = -dz / d * HW, pz = dx / d * HW;
    let ox = st[o + 2], oz = st[o + 3]; if (ox === 0 && oz === 0) { ox = px; oz = pz; }
    const q = this.head, p = q * 12, b = q * 4, t = G.time;
    const P = this.pos;
    P[p] = st[o] + ox; P[p + 1] = y; P[p + 2] = st[o + 1] + oz;
    P[p + 3] = st[o] - ox; P[p + 4] = y; P[p + 5] = st[o + 1] - oz;
    P[p + 6] = x + px; P[p + 7] = y; P[p + 8] = z + pz;
    P[p + 9] = x - px; P[p + 10] = y; P[p + 11] = z - pz;
    for (let k = 0; k < 4; k++) { this.birth[b + k] = t; this.str[b + k] = strength; }
    this.head = (q + 1) % this.max; this.dirty = true;
    st[o] = x; st[o + 1] = z; st[o + 2] = px; st[o + 3] = pz;
  }
  flush() {
    if (!this.dirty) return; this.dirty = false;
    this.aPos.needsUpdate = true; this.aBirth.needsUpdate = true; this.aStr.needsUpdate = true;
  }
}

// ───────────────────────── init ─────────────────────────
function makeIM(geo, mat, max, shadow) {
  const m = new THREE.InstancedMesh(geo, mat, max);
  m.count = 0; m.frustumCulled = false; m.visible = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.castShadow = !!shadow && G.quality.shadows !== false; m.receiveShadow = !!shadow;
  G.scene.add(m);
  return m;
}
function ensureInit() {
  if (ready) return; ready = true;
  const lampTex = makeLampAtlas(), plateTex = makePlateAtlas();
  makeMaterials(lampTex, plateTex);
  for (const type of VEHICLE_TYPES) {
    const T = buildType(type);
    T.body = makeIM(T.geo.body, MAT.paint, MAXI, true);
    T.body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    T.iTone = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    T.iFin = new THREE.InstancedBufferAttribute(new Float32Array(MAXI), 1).setUsage(THREE.DynamicDrawUsage);
    T.geo.body.setAttribute('iTone', T.iTone); T.geo.body.setAttribute('iFin', T.iFin);
    T.glass = makeIM(T.geo.glass, MAT.glass, MAXI, true);
    T.glass.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    T.trim = makeIM(T.geo.trim, MAT.trim, MAXI, true);
    T.lamp = makeIM(T.geo.lamp, MAT.lamp, MAXI, false);
    T.detail = makeIM(T.geo.detail, MAT.trim, MAXI, false);
    T.glass.instanceMatrix = T.body.instanceMatrix; T.trim.instanceMatrix = T.body.instanceMatrix; T.lamp.instanceMatrix = T.body.instanceMatrix;
    T.iLampA = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 4), 4).setUsage(THREE.DynamicDrawUsage);
    T.iLampB = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 4), 4).setUsage(THREE.DynamicDrawUsage);
    T.geo.lamp.setAttribute('iLampA', T.iLampA); T.geo.lamp.setAttribute('iLampB', T.iLampB);
    if (T.geo.rider) {
      T.rider = makeIM(T.geo.rider, MAT.rider, MAXI, true); T.nr = 0;
      T.rider.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
      T.jackets = (JACKETS[type] || JACKETS.bike).map(c => new THREE.Color(c));
    }
    T.n = 0; T.nd = 0;
    TYPES[type] = T;
  }
  tyreMesh = makeIM(tyreGeo(), MAT.tyre, MAXV * 4, true);
  tyreFar = makeIM(tyreFarGeo(), MAT.tyre, MAXV * 4, true);
  rimFar = makeIM(rimFarGeo(), MAT.rim, MAXV * 4, false);
  rimFar.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXV * 12).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
  for (const d of RIM_DESIGNS) {
    const m = makeIM(rimGeo(d), MAT.rim, MAXV * 4, false); m.userData.n = 0;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXV * 12).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    RIMS[d] = m;
  }
  rimMesh = RIMS.five;
  for (const k in TYPES) { TYPES[k].rimM = RIMS[RIM_OF[k]] || RIMS.five; TYPES[k].cal = CAL_COL[k] != null && !TYPES[k].bike ? new THREE.Color(CAL_COL[k]) : null; }
  caliperMesh = makeIM(caliperGeo(), MAT.trim, MAXV * 4, false);
  caliperMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXV * 12).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
  const pg = new THREE.PlaneGeometry(1, 0.5);
  plateMesh = makeIM(pg, MAT.plate, MAXV * 4, false);
  plateCell = new THREE.InstancedBufferAttribute(new Float32Array(MAXV * 8), 2).setUsage(THREE.DynamicDrawUsage);
  pg.setAttribute('iCell', plateCell);
  const poolG = new THREE.PlaneGeometry(1, 1); poolG.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ map: makePoolTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
  // additive + fog would turn far pools into pale blobs: no fog, faded by distance in visuals() instead
  poolMesh = makeIM(poolG, poolMat, MAXV * 2, false);
  poolMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXV * 6), 3).setUsage(THREE.DynamicDrawUsage);
  poolMesh.layers.set(LAYER.FX); poolMesh.renderOrder = 1;
  const gt = makeGlowTex(), stx = makeSmokeTex();
  glow = new Points(MAXV * 14, gt, true, false);
  smoke = new Points(900, stx, false, true);
  fire = new Points(360, gt, true, true);
  skid = new Skids(1600);
  for (let i = 0; i < 2; i++) {
    const sl = new THREE.SpotLight(0xfff0dc, 0, 80, 0.5, 0.65, 1.35);
    sl.castShadow = false; G.scene.add(sl); G.scene.add(sl.target); spots.push(sl);
  }
}
export function init() { ensureInit(); G.on('hit', onHitEvent); }
/** Triangles per type in the shared model (body + glass + trim + lamps + near detail [+ rider]). For tests / reports. */
export function modelStats() {
  ensureInit();
  const tri = g => g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0, out = {};
  for (const k in TYPES) {
    const G2 = TYPES[k].geo;
    out[k] = Math.round(tri(G2.body) + tri(G2.glass) + tri(G2.trim) + tri(G2.lamp) + tri(G2.detail) + tri(G2.rider));
  }
  for (const d in RIMS) out['wheel-' + d] = Math.round(tri(tyreMesh.geometry) + tri(RIMS[d].geometry));
  return out;
}

// ───────────────────────── round 3: blows, dents, cracked glass, alarms, landing on a car ─────────────────────────
// Dents and glass cracks are decals laid on the exact shell (loft surf queries) at the strike point, kept per car in
// v.dents (Matrix4 in the car frame) and drawn with two InstancedMeshes (≤ 2 draw calls, only near damaged cars).
let dentMesh = null, crackMesh = null, dentsOn = false;
const DENT_MAX = 6, CRACK_MAX = 3, DECAL_MAX = 160;
const _hP = new THREE.Vector3(), _hN = new THREE.Vector3(), _hX = new THREE.Vector3(), _hY = new THREE.Vector3(), _hU = new THREE.Vector3(0, 1, 0), _vH = new THREE.Vector3();
function makeDentTex() {
  const r = rng(913);
  return canvasTex(128, 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    // the hollow: a soft dark crescent on the upper rim (shadow), a pale one under it (the far wall catching light)
    for (let i = 0; i < 18; i++) {
      const t = i / 17, a = 0.05 + 0.4 * Math.sin(t * Math.PI);
      ctx.strokeStyle = `rgba(0,0,0,${(a * 0.8).toFixed(3)})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(64, 66, 50 - t * 30, 30 - t * 17, 0, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${(a * 0.22).toFixed(3)})`;
      ctx.beginPath(); ctx.ellipse(64, 60, 48 - t * 30, 28 - t * 17, 0, Math.PI * 0.1, Math.PI * 0.9); ctx.stroke();
    }
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 42);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.6, 'rgba(0,0,0,0.24)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(64, 64, 46, 28, 0, 0, Math.PI * 2); ctx.fill();
    // a crease across it and paint scraped to bare metal
    ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(26, 70); ctx.quadraticCurveTo(64, 56, 102, 64); ctx.stroke();
    for (let i = 0; i < 26; i++) {
      const x = 40 + r() * 48, y = 56 + r() * 16, l = 6 + r() * 16, k = 0.55 + r() * 0.4;
      ctx.strokeStyle = `rgba(214,216,220,${k.toFixed(2)})`; ctx.lineWidth = 0.6 + r() * 1.1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + l, y - 2 + r() * 4); ctx.stroke();
    }
  }, { aniso: 2 });
}
function makeCrackTex() {
  const r = rng(4417);
  return canvasTex(128, 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    // a smashed pane (a blunt blow), not a neat hole: off-centre crush, long uneven radials, broken rings
    ctx.fillStyle = 'rgba(225,230,236,0.35)';
    ctx.beginPath(); for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, rr = 5 + r() * 9; ctx.lineTo(64 + Math.cos(a) * rr, 64 + Math.sin(a) * rr); } ctx.fill();
    const N = 11, ends = [];
    ctx.strokeStyle = 'rgba(235,240,245,0.9)'; ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {          // radial cracks, kinked
      const a = (i + r() * 0.8) / N * Math.PI * 2, L = 26 + r() * 36;
      let x = 64, y = 64; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x, y);
      for (let s = 1; s <= 4; s++) { const aa = a + (r() - 0.5) * 0.35; x = 64 + Math.cos(aa) * L * s / 4; y = 64 + Math.sin(aa) * L * s / 4; ctx.lineTo(x, y); }
      ctx.stroke(); ends.push(a);
    }
    ctx.lineWidth = 0.9; ctx.strokeStyle = 'rgba(235,240,245,0.65)';
    for (const rad of [10, 19, 31]) {      // broken rings between the radials
      ctx.beginPath();
      for (let i = 0; i <= N; i++) { if (r() < 0.3) { ctx.stroke(); ctx.beginPath(); continue; } const a = ends[i % N] + (i >= N ? Math.PI * 2 : 0), rr = rad * (0.85 + r() * 0.3); const x = 64 + Math.cos(a) * rr, y = 64 + Math.sin(a) * rr; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.stroke();
    }
  }, { aniso: 2 });
}
function ensureDecals() {
  if (dentMesh) return;
  const g = new THREE.PlaneGeometry(1, 1);
  const mk = (map, crack) => {
    const m = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: crack ? 0.2 : 0.42, metalness: crack ? 0 : 0.25,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    if (crack) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = map; m.emissiveIntensity = 0.12; }
    const im = new THREE.InstancedMesh(g, m, DECAL_MAX);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.count = 0; im.visible = false; im.frustumCulled = false;
    im.castShadow = false; im.receiveShadow = false; im.userData.noMirror = true; im.layers.set(LAYER.FX); im.renderOrder = 2;
    G.scene.add(im); return im;
  };
  dentMesh = mk(makeDentTex(), false); crackMesh = mk(makeCrackTex(), true);
}
/** Lay a decal on the shell. where: ±1 flank (sd) / 'F' / 'R'; a = loft z (flank) or x (ends); y height. */
function addDecal(v, T, where, a, y, crack, size) {
  const xs = typeof where === 'number' ? T.surf.xAt(a, y) : 1;
  if (!(xs > 0.05)) return false;
  T.surf.centre(where, a, y, _hP, _hN);
  if (!(_hN.lengthSq() > 0.5)) return false;
  _hX.crossVectors(_hU, _hN); if (_hX.lengthSq() < 1e-4) _hX.set(1, 0, 0); _hX.normalize();
  _hY.crossVectors(_hN, _hX);
  const m = new THREE.Matrix4().makeBasis(_hX, _hY, _hN);
  const roll = (Math.random() - 0.5) * 0.5; m.multiply(new THREE.Matrix4().makeRotationZ(roll));
  m.scale(_sc.set(size * (crack ? 1.15 : 1.2 + Math.random() * 0.3), size * (crack ? 0.9 : 0.75 + Math.random() * 0.2), 1));
  m.setPosition(_hP.x + _hN.x * 0.006, _hP.y + _hN.y * 0.006, _hP.z + _hN.z * 0.006);
  const L = v.dents || (v.dents = []);
  let n = 0, oldest = -1; for (let i = 0; i < L.length; i++) if (L[i].crack === crack) { n++; if (oldest < 0) oldest = i; }
  if (n >= (crack ? CRACK_MAX : DENT_MAX)) L.splice(oldest, 1);
  L.push({ m, crack });
  return true;
}
function startAlarm(v) {
  v._alarmEnd = G.time + 20;
  if (v.alarm) return;
  v.alarm = true; v.hazard = true;
  G.emit('alarm', { vehicle: v, on: true });
}
function stopAlarm(v) {
  if (!v.alarm) return;
  v.alarm = false; if (!v._deadHaz) v.hazard = false;
  G.emit('alarm', { vehicle: v, on: false });
}
const alarmable = v => !v.driver && !v.kinematic && !v.spec.bike && v.type !== 'police' && !v.dead && !v.display;
/** Someone struck this vehicle (combat.js). dmg = weapon damage; info {weapon, x, z, y?, dx, dz} — x, z = the strike point
 *  (or the attacker), dx, dz = the blow's direction. Effects: health (weapon-scaled, armour applies), a dent on the panel
 *  that was hit (bat / bokken / katana), glass that cracks under repeated blows or a blow at window height, the car rocks
 *  on its springs, a parked car's alarm goes off (hazards flash 20 s, event 'alarm' {vehicle, on}), and v.struckT = G.time
 *  so traffic.js makes the AI driver react. The same blow reported twice in one frame (call + 'hit' event) counts once.
 *  Returns {dent, crack, alarm, health} or null. */
export function hitVehicle(v, dmg, info = {}) {
  if (!v || v.removed || !(dmg > 0)) return null;
  ensureInit();
  if (v._hitT === G.time) return { dent: false, crack: false, alarm: !!v.alarm, health: v.health };
  v._hitT = G.time;
  const w = info.weapon || 'fists', s = v.spec, T = TYPES[v.type];
  const blunt = w === 'bat' || w === 'bokken', sharp = w === 'katana', thrown = w === 'shuriken';
  v.damage(dmg * (thrown ? 0.04 : blunt ? 0.26 : sharp ? 0.18 : 0.06));
  v.hits = (v.hits || 0) + 1; v.struckT = G.time;
  if (info.x != null) { v.struckX = info.x; v.struckZ = info.z; }
  else if (G.player && G.player.pos) { v.struckX = G.player.pos.x; v.struckZ = G.player.pos.z; }
  else { v.struckX = v.pos.x; v.struckZ = v.pos.z; }
  // strike point in the car frame (x = left, z = forward)
  const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
  let dx = v.struckX - v.pos.x, dz = v.struckZ - v.pos.z;
  let lx = dx * c - dz * sn, lz = dx * sn + dz * c;
  if (Math.abs(lx) < 0.3 && Math.abs(lz) < 0.3 && (info.dx || info.dz)) {   // only the blow direction: it came from the other way
    lx = -(info.dx * c - info.dz * sn) * 3; lz = -(info.dx * sn + info.dz * c) * 3;
  }
  const flank = Math.abs(lx) / v.halfW > Math.abs(lz) / v.halfL;
  const kick = blunt ? 0.95 : sharp ? 0.5 : thrown ? 0.08 : 0.4;
  if (s.bike) v.lean = (v.lean || 0) + (lx > 0 ? 0.07 : -0.07) * kick;
  else if (flank) v._rollV += (lx > 0 ? 1 : -1) * kick;
  else v._pitchV += (lz > 0 ? -1 : 1) * kick * 0.6;
  let dent = false, crack = false;
  if (!s.bike && T && T.surf && (blunt || sharp)) {
    ensureDecals();
    const M = T.M, z0 = M.z0 || 0, hy = info.y ?? 0.85;
    if (flank) {
      const sd = lx > 0 ? 1 : -1, zL = clamp(lz + T.hl, z0 + 0.3, s.len - 0.3), belt = pl(M.belt, zL);
      const y = clamp(Math.min(hy, belt - 0.1), M.sill + 0.12, Math.max(M.sill + 0.12, belt - 0.06));
      const r0 = M.roof[0][0], r1 = M.roof[M.roof.length - 1][0];
      const wantCrack = hy > belt + 0.05 || (v.hits >= 3 && (blunt ? Math.random() < 0.6 : Math.random() < 0.3));
      if (!(hy > belt + 0.05)) dent = addDecal(v, T, sd, zL, y, false, blunt ? 0.3 : 0.24);
      if (wantCrack) {
        const zG = clamp(zL, r0 + 0.35, r1 - 0.35), bG = pl(M.belt, zG), rG = pl(M.roof, zG);
        if (rG > bG + 0.25) crack = addDecal(v, T, sd, zG, bG + Math.min(0.24, (rG - bG) * 0.45), true, Math.min(0.5 + Math.random() * 0.2, (rG - bG) * 1.1));
      }
    } else {
      const front = lz > 0, bz = front ? s.len - 0.35 : z0 + 0.35, belt = pl(M.belt, bz);
      const y = clamp(Math.min(hy, belt - 0.08), M.sill + 0.14, Math.max(M.sill + 0.14, belt - 0.08));
      dent = addDecal(v, T, front ? 'F' : 'R', clamp(lx, -v.halfW * 0.65, v.halfW * 0.65), y, false, blunt ? 0.3 : 0.24);
      if (v.hits >= 3 && blunt && Math.random() < 0.5) crack = true;
    }
    if (crack) v._glassK = Math.min(0.8, (v._glassK || 0) + 0.2);
  }
  if (alarmable(v)) startAlarm(v);
  return { dent, crack, alarm: !!v.alarm, health: v.health };
}
/** Someone landed on this vehicle at (x, z) falling at vy m/s (player.js): the body sinks on its springs and settles,
 *  tipping toward the side that was landed on; a hard landing on a parked car sets its alarm off. */
export function landOn(v, x, z, vy = 3) {
  if (!v || v.removed || v.spec.bike) return;
  const k = clamp(Math.abs(vy || 0), 0, 14), c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
  const dx = x - v.pos.x, dz = z - v.pos.z, lx = dx * c - dz * sn, lz = dx * sn + dz * c;
  v._heaveV = (v._heaveV || 0) + k * 0.06;
  v._pitchV += clamp(lz / v.halfL, -1, 1) * k * 0.05;
  v._rollV -= clamp(lx / v.halfW, -1, 1) * k * 0.04;
  if (k > 9) v.damage(2);
  if (k > 4 && alarmable(v)) startAlarm(v);
}
function onHitEvent(d) {   // combat.js reports a hit on a vehicle without calling hitVehicle: find it and apply
  if (!d || d.target !== 'vehicle' || !(d.dmg > 0)) return;
  let best = d.vehicle || null;
  if (!best) {
    let bd = Infinity;
    for (const v of G.vehicles) {
      if (v.removed) continue;
      const dx = v.pos.x - d.x, dz = v.pos.z - d.z, q = dx * dx + dz * dz, r = v.radius + 1.2;
      if (q < r * r && q < bd) { bd = q; best = v; }
    }
  }
  if (best) hitVehicle(best, d.dmg, d);
}

// ───────────────────────── Vehicle ─────────────────────────
class Vehicle {
  constructor(type, x, z, yaw, opts) {
    this.type = VEHICLE_SPECS[type] ? type : 'sedan'; this.spec = VEHICLE_SPECS[this.type];
    const s = this.spec;
    this.color = opts.color ?? defaultColor(this.type);
    this._lin = new THREE.Color(this.color);
    // v2 look: finish 0 solid | 1 metallic | 2 pearl; tone = roof colour for two-tone paint (hex) or null
    this.finish = opts.finish ?? defaultFinish(this.type, this.color);
    this.tone = opts.tone !== undefined ? opts.tone : defaultTone(this.type, this.color);
    this._tone = new THREE.Color(this.tone ?? this.color);
    this.group = new THREE.Group(); this.group.name = 'vehicle:' + this.type;
    G.scene.add(this.group);
    this.pos = this.group.position; this.yaw = yaw; this.vel = new THREE.Vector3(); this.speed = 0;
    this.controls = { throttle: 0, steer: 0, handbrake: false, horn: false };
    this.driver = opts.driver ?? null; this.kinematic = !!opts.kinematic; this.parked = !!opts.parked;
    this.health = 100; this.dead = false; this.rpm = 0; this.gear = 0; this.slip = 0; this.braking = false; this.siren = false; this.lightsOn = true;
    this.signal = 0; this.hazard = false; this.vacant = true; this.removed = false;
    // v2: nitro tank 0..1, tuning levels (venues.js writes), boosting (nitro burning now), bike lean (rad, + = left)
    this.nitro = 1; this.boosting = false; this.lean = s.bike && !this.driver && !this.kinematic ? 0.2 : 0;
    this.tune = { engine: 0, tyres: 0, nitro: 0, armor: 0 };
    this._nitroIdle = 9; this._boostT = 0;
    this.halfL = s.len / 2; this.halfW = s.wid / 2; this.radius = Math.hypot(this.halfL, this.halfW); this.ai = null;
    this.plate = opts.plate ?? plateFor(this.type);
    // physics state (body frame: _u forward, _vl left, _r yaw rate)
    const wb = s.wb;
    this._P = { a: wb * 0.47, b: wb * 0.53, Iz: s.mass * (s.len * s.len + s.wid * s.wid) / 12 * 0.9, cf: 9, cr: 10.5,
      kAero: 0.25 * (s.power || 50) / Math.pow(s.maxSpeed, 3),   // aero drag (1/m): ~25 % of the power at top speed
      revMax: this.type === 'bus' ? 4 : 9, frag: this.type === 'bus' ? 0.35 : (this.type === 'kei' || this.type === 'keitruck') ? 1.2 : 1,
      ...(FEEL[this.type] || FEEL.sedan) };
    this._P.Iz *= this._P.iz || 1;
    this._u = 0; this._vl = 0; this._r = 0; this._yr = 0; this._thr = 0; this._delta = 0; this._ax = 0; this._ay = 0;
    this._roll = 0; this._pitch = 0; this._rollV = 0; this._pitchV = 0; this._heave = 0; this._heaveV = 0; this._gy = 0; this._tp = 0; this._tr = 0;
    this._spinF = 0; this._spinR = 0; this._spin = 0; this._rpmRaw = 0; this._shiftT = 0;
    this._px = x; this._pz = z; this._pyaw = yaw; this._pspeed = 0; this._kinPrev = this.kinematic;
    this._hornPrev = false; this._crashT = -10; this._lastImp = 0; this._smokeT = 0; this._tyreT = 0; this._rest = 0; this._sleep = false;
    this._sk = new Float32Array(8); this._skOn = new Uint8Array(2); this._cc = new Float32Array(6);
    this._lamp = new Float32Array(8); this._spW = NaN; this._hf = NaN; this._hr = NaN;
    this.setPose(x, z, yaw);
  }
  setPose(x, z, yaw, keepVel = false) {
    this.pos.set(x, groundY(x, z), z); this.yaw = yaw; this.group.rotation.y = yaw; this._gy = this.pos.y;
    if (!keepVel) { this.vel.set(0, 0, 0); this.speed = 0; this._u = 0; this._vl = 0; this._r = 0; this._px = x; this._pz = z; this._pyaw = yaw; }
  }
  damage(a) {
    if (!(a > 0)) return;
    const ar = this.tune ? clamp(this.tune.armor || 0, 0, 2) : 0; if (ar) a *= 1 - 0.2 * ar;
    this.health = Math.max(0, this.health - a);
    if (this.health <= 0 && !this.dead) { this.dead = true; this.rpm = 0; }
  }
}
/** Create a vehicle, add it to the scene and to G.vehicles. opts: {driver, kinematic, parked, color, plate}. */
export function createVehicle(type, x, z, yaw = 0, opts = {}) { ensureInit(); const v = new Vehicle(type, x, z, yaw, opts); G.vehicles.push(v); return v; }
/** Remove a vehicle from the scene and from G.vehicles. */
export function removeVehicle(v) {
  if (!v) return;
  if (v.alarm) stopAlarm(v);
  G.scene.remove(v.group); const k = G.vehicles.indexOf(v); if (k >= 0) G.vehicles.splice(k, 1); v.removed = true;
}
/** Nearest live vehicle within maxDist of (x,z) that passes filter(v), or null. */
export function nearestVehicle(x, z, maxDist = Infinity, filter = null) {
  let best = null, bd = maxDist * maxDist;
  for (const v of G.vehicles) {
    if (v.removed) continue;
    const dx = v.pos.x - x, dz = v.pos.z - z, d = dx * dx + dz * dz;
    if (d < bd && (!filter || filter(v))) { bd = d; best = v; }
  }
  return best;
}
/** Full repair: health 100, engine alive, smoke gone. */
export function repair(v) { if (!v) return; v.health = 100; v.dead = false; v._smokeT = 0; if (v._deadHaz) { v.hazard = false; v._deadHaz = false; } }
/** New paint (hex). Without a colour picks a fresh one from the type's palette. */
export function respray(v, color, opts = {}) {
  if (!v) return;
  let c = color ?? defaultColor(v.type);
  if (color == null) for (let i = 0; i < 4 && c === v.color; i++) c = defaultColor(v.type);
  v.color = c; v._lin.setHex(c);
  if (opts.tone !== undefined) v.tone = opts.tone;
  if (opts.finish != null) v.finish = opts.finish; else if (color == null) v.finish = defaultFinish(v.type, c);
  if (v._tone) v._tone.setHex(v.tone ?? c);
}
/** Paint looks for menus (body shop / dealer): [{name, jp, color, finish, tone}]. Original names. */
export const PAINTS = [
  { name: 'Moon Pearl', jp: '月光パール', color: 0xeceef0, finish: 2, tone: null },
  { name: 'Ink Black', jp: '墨ブラック', color: 0x111214, finish: 1, tone: null },
  { name: 'Lantern Red', jp: '提灯レッド', color: 0xd8141c, finish: 0, tone: null },
  { name: 'Canal Blue', jp: '運河ブルー', color: 0x1d47b8, finish: 1, tone: null },
  { name: 'Yuzu Yellow', jp: '柚子イエロー', color: 0xf0b81a, finish: 0, tone: 0x0e0f11 },
  { name: 'Neon Lime', jp: 'ネオンライム', color: 0x8fcf2a, finish: 2, tone: 0x0e0f11 },
  { name: 'Ember Orange', jp: '残り火オレンジ', color: 0xf06a12, finish: 1, tone: 0x0e0f11 },
  { name: 'Night Teal', jp: '夜霧ティール', color: 0x1f8c8c, finish: 2, tone: null },
  { name: 'Plum Pearl', jp: '梅パープル', color: 0x4a1f7a, finish: 2, tone: null },
  { name: 'Gunmetal', jp: 'ガンメタ', color: 0x5c6168, finish: 1, tone: null },
];

// ───────────────────────── physics ─────────────────────────
const GEART = [0.26, 0.45, 0.64, 0.83, 1.04];
const GEARM = [0.6, 1.0, 0.93, 0.87, 0.82, 0.78];   // launch-force share per gear (index = gear; 0 = neutral)
const isDyn = v => !v.kinematic && !v.parked && !v.removed;
// Per-type character. loose: how much drive force eats rear lateral grip (0 = planted, 1 = full friction circle →
// the tail steps out under power); lmax caps that loss so it stays catchable. roll / pitch: body motion scale.
// iz: extra yaw inertia (short light cars would otherwise spin on a handbrake tap). shift: gear-change cut (s).
const FEEL = {
  kei: { loose: 0.2, lmax: 0.6, roll: 1.2, pitch: 1.15, iz: 1.35 },
  sedan: { loose: 0.5, lmax: 0.8, roll: 1.0, pitch: 1.0 },
  taxi: { loose: 0.45, lmax: 0.8, roll: 1.1, pitch: 1.05 },
  sport: { loose: 0.9, lmax: 0.82, roll: 0.7, pitch: 0.75, shift: 0.1 },
  van: { loose: 0.45, lmax: 0.8, roll: 1.35, pitch: 1.25, iz: 1.1 },
  keitruck: { loose: 0.6, lmax: 0.8, roll: 1.25, pitch: 1.2, iz: 1.4 },
  police: { loose: 0.55, lmax: 0.8, roll: 0.95, pitch: 0.95, shift: 0.12 },
  bus: { loose: 0.3, lmax: 0.6, roll: 1.1, pitch: 0.8, shift: 0.22 },
  supercar: { loose: 0.7, lmax: 0.8, roll: 0.55, pitch: 0.6, shift: 0.07 },
  hatch: { loose: 0.3, lmax: 0.7, roll: 0.9, pitch: 0.9, iz: 1.15, shift: 0.1 },
  suv: { loose: 0.4, lmax: 0.7, roll: 1.25, pitch: 1.1, iz: 1.1 },
  bike: { loose: 0.12, lmax: 0.45, roll: 0, pitch: 0.7, iz: 1.5, shift: 0.07, frag: 1.1 },
  scooter: { loose: 0.1, lmax: 0.4, roll: 0, pitch: 0.9, iz: 1.5, shift: 0.05, frag: 1.1 },
  pbike: { loose: 0.12, lmax: 0.45, roll: 0, pitch: 0.7, iz: 1.5, shift: 0.07, frag: 1.0 },
};
// wet: grip lost on a fully wet road; brakeMu: brake decel cap (× grip × g); align / alignCos: wall-scrape nose swing rate and
// the widest angle it applies to; gov0/gov1: slip angles (rad) where power-oversteer fades out; hbGrip: rear grip with the
// handbrake on; sv0/sv1: sideways speeds (m/s) where a slow car switches from rolling-true steering to tyre dynamics.
// v2 nitro: boost (drive force ×), boostTop (top speed ×), burn (s for a base tank), refill (s from empty), delay (s before refill).
const TUNE = { wet: 0.12, brakeMu: 1.3, align: 12, alignCos: 0.45, gov0: 0.15, gov1: 0.36, hbGrip: 0.4, sv0: 2.5, sv1: 5.5,
  boost: 1.55, boostTop: 1.15, burn: 3.5, refill: 14, delay: 1.0, hitCap: 60 };
const ZERO_TUNE = { engine: 0, tyres: 0, nitro: 0, armor: 0 };

function updateGear(v, dt, thr, u) {
  const s = v.spec, au = Math.abs(u);
  if (v._shiftT > 0) v._shiftT -= dt;
  if (u < -0.3 && thr < 0) v.gear = -1;
  else if (v.driver == null && au < 0.1 && !v.kinematic) v.gear = 0;
  else if (v.gear < 1) v.gear = 1;
  if (v.gear >= 1) {
    const raw = au / (s.maxSpeed * GEART[v.gear - 1]);
    if (raw > 0.97 && v.gear < 5) { v.gear++; v._shiftT = v._P.shift ?? 0.14; }
    else if (v.gear > 1 && au < s.maxSpeed * GEART[v.gear - 2] * 0.62) v.gear--;
  }
  const raw = v.gear === -1 ? au / 9 : v.gear === 0 ? 0 : au / (s.maxSpeed * GEART[v.gear - 1]);
  v._rpmRaw = clamp(raw, 0, 1);
  let target = 0.13 + 0.85 * v._rpmRaw;
  if (v._spin > 0.1) target = Math.max(target, 0.62 + 0.35 * v._spin);
  if (thr > 0.1 && au < 1.5) target = Math.max(target, 0.22 + 0.3 * thr);
  if (v.gear === 0) target = 0.13 + (thr > 0 ? 0.5 * thr : 0);
  if (v._shiftT > 0) target *= 0.72;
  if (v.dead) target = 0;
  v.rpm = damp(v.rpm, target, v._shiftT > 0 ? 18 : 9, dt);
}

/** Shower of sparks at a contact point (normal nx, nz points away from the obstacle); k ≈ hit speed (m/s). */
function sparks(x, y, z, nx, nz, k) {
  if (!fire) return;
  const n = Math.min(14, Math.round(k * (G.quality && G.quality.level === 'low' ? 0.5 : 1)));
  for (let i = 0; i < n; i++) {
    const sp = 2 + Math.random() * k * 0.6, tx = -nz, tz = nx, side = (Math.random() - 0.5) * 2;
    fire.emit(x, y + (Math.random() - 0.3) * 0.3, z, (nx * 0.6 + tx * side) * sp, 0.5 + Math.random() * 2.5, (nz * 0.6 + tz * side) * sp,
      0.18 + Math.random() * 0.3, 0.07, 0.025, 3.4, 1.7, 0.55, 1, 2.6);
  }
}
const _cp = { x: 0, z: 0 };
/** 3 circles along the body against the static world. Returns the largest velocity change (m/s). */
function collideStatic(v, h) {
  const m = v.spec.mass, Iz = v._P.Iz, rad = v.halfW + 0.04, off = Math.max(0, v.halfL - v.halfW);
  let fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  let maxDv = 0;
  for (let k = -1; k <= 1; k++) {
    const ox = fx * off * k, oz = fz * off * k, cx = v.pos.x + ox, cz = v.pos.z + oz;
    _cp.x = cx; _cp.z = cz;
    const res = resolveCircle(_cp, rad, 0.3);
    if (!res.hit) continue;
    const nx = res.nx, nz = res.nz, pc = res.collider;
    v.pos.x += _cp.x - cx; v.pos.z += _cp.z - cz;
    if (pc && pc.t === 1 && pc.r < 0.3) { const dv = poleHit(v, nx, nz, fx, fz, pc, _cp.x - cx, _cp.z - cz); if (dv > maxDv) maxDv = dv; continue; }
    const rcx = ox - nx * rad, rcz = oz - nz * rad;
    let wx = fx * v._u + fz * v._vl, wz = fz * v._u - fx * v._vl;
    const vpx = wx + v._r * rcz, vpz = wz - v._r * rcx, vn = vpx * nx + vpz * nz;
    if (vn >= 0) continue;
    const e = 0.04 + 0.16 * (1 - smoothstep(3, 15, -vn)) + 0.1 * smoothstep(15, 45, -vn);   // medium hits barely bounce, huge ones rebound a little
    const cr = rcz * nx - rcx * nz, j = -(1 + e) * vn / (1 / m + cr * cr / Iz);
    wx += j * nx / m; wz += j * nz / m;
    v._r = clamp(v._r + j * cr / Iz * 0.7 + (-vn > 12 ? (Math.random() < 0.5 ? -1 : 1) * Math.min(1.3, -vn * 0.022) : 0), -3.5, 3.5);
    const tx = -nz, tz = nx, vt = vpx * tx + vpz * tz, ft = Math.min(Math.abs(vt) * 0.5, 0.3 * j / m) * Math.sign(vt);
    wx -= tx * ft; wz -= tz * ft;
    // glancing hit on a wall while moving forward: swing the nose toward the wall line (world velocity kept) so the car
    // scrapes along it and carries on, instead of pinning its nose into the wall and stopping dead
    if (h > 0 && wx * fx + wz * fz > 1.5) {
      let ax = tx, az = tz; if (ax * fx + az * fz < 0) { ax = -ax; az = -az; }
      if (ax * fx + az * fz > TUNE.alignCos && Math.abs(wx * ax + wz * az) > 2.5) {
        v.yaw += angleDiff(v.yaw, Math.atan2(ax, az)) * (1 - Math.exp(-TUNE.align * h));
        v._r *= 0.85; fx = Math.sin(v.yaw); fz = Math.cos(v.yaw);
      }
    }
    v._u = wx * fx + wz * fz; v._vl = wx * fz - wz * fx;
    const dv = j / m; if (dv > maxDv) maxDv = dv;
    if ((dv > 3 || Math.abs(vt) > 7) && G.time > (v._sparkT || 0)) { v._sparkT = G.time + 0.035; sparks(cx - nx * rad, v.pos.y + 0.35, cz - nz * rad, nx, nz, Math.max(dv, Math.abs(vt) * 0.4)); }
  }
  return maxDv;
}

/** Thin pole (lamp post, sign pole): a glancing, lossy hit instead of a dead stop. The first contact costs ~35% of the
 *  speed, turns the car a little away from the pole and does modest damage. While still touching (0.6 s) the pole's
 *  push-back along the car is turned into a sideways shove, so the car slides round the pole and carries on.
 *  (pdx, pdz) = the push resolveCircle already applied. Returns the velocity change reported as the crash impulse. */
function poleHit(v, nx, nz, fx, fz, c, pdx, pdz) {
  const latH = (c.x - v.pos.x) * fz - (c.z - v.pos.z) * fx;          // > 0: pole on the car's left
  const aw = Math.abs(latH) > 0.03 ? -Math.sign(latH) : (v._poleS || (Math.random() < 0.5 ? 1 : -1));
  v._poleS = aw;                                                      // +1 = shove to the left
  const ph = pdx * fx + pdz * fz;                                     // push along the car (back for a head-on hit)
  v.pos.x += -fx * ph * 0.85 + fz * aw * Math.abs(ph) * 0.95;
  v.pos.z += -fz * ph * 0.85 - fx * aw * Math.abs(ph) * 0.95;
  let wx = fx * v._u + fz * v._vl, wz = fz * v._u - fx * v._vl;
  const vn = wx * nx + wz * nz;
  if (vn >= 0) return 0;
  const sp = Math.hypot(wx, wz);
  const fresh = v._poleC !== c || G.time - v._poleT > 0.6;
  v._poleC = c; v._poleT = G.time;
  const latW = Math.abs(nx * fz - nz * fx);                           // 1 = side contact, 0 = nose/tail contact
  wx -= vn * nx * latW; wz -= vn * nz * latW;                         // only a side hit kills the inward motion
  let dv = 0;
  if (fresh && sp > 1.2) {
    const th = (0.1 + 0.2 * (1 - Math.min(1, Math.abs(latH) / (v.halfW + 0.3)))) * aw;   // phi > 0 = turn left
    const cs = Math.cos(th), sn = Math.sin(th), keep = 0.65;
    const m = Math.hypot(wx, wz), k = m > 0.05 ? keep * sp / m : 0;
    const rx = (wx * cs + wz * sn) * k, rz = (-wx * sn + wz * cs) * k;
    wx = rx; wz = rz;
    v._r = clamp(v._r + th * 2.5, -3.5, 3.5);
    v.damage(clamp(sp * 0.45, 1, 10) * v._P.frag);
    dv = Math.min(sp * 0.35, 3.4);                                    // loud enough for 'crash', below the extra-damage threshold
  }
  v._u = wx * fx + wz * fz; v._vl = wx * fz - wz * fx;
  return dv;
}

function physics(v, dt) {
  const s = v.spec, c = v.controls, P = v._P;
  if (v._kinPrev) { v._u = v.speed; v._vl = 0; v._r = v._yr || 0; v._sleep = false; }
  if (v._sleep) {
    if (v.driver || Math.abs(c.throttle || 0) > 0.02) v._sleep = false;
    else { v.speed = 0; v.vel.set(0, 0, 0); v.slip = 0; v.braking = false; v._spin = 0; updateGear(v, dt, 0, 0); return; }
  }
  if (dt <= 0) return;
  const tu = v.tune || ZERO_TUNE, lE = clamp(tu.engine || 0, 0, 3), lT = clamp(tu.tyres || 0, 0, 2);
  const boost = v.boosting && !v.dead;
  let thrIn = v.driver == null && Math.abs(c.throttle || 0) < 0.02 ? 0 : clamp(c.throttle || 0, -1, 1);
  if (boost && thrIn >= 0) thrIn = 1;                                // nitro implies full throttle
  const rate = Math.abs(thrIn) > Math.abs(v._thr) ? 6 : 9;
  v._thr += clamp(thrIn - v._thr, -rate * dt, rate * dt);
  const thr = v._thr, hb = !!c.handbrake || (v.driver == null && Math.abs(v._u) < 2);
  const m = s.mass, wb = s.wb, a = P.a, b = P.b, Iz = P.Iz;
  const mu = s.grip * (1 + 0.05 * lT) * (1 - TUNE.wet * (G.env.wet || 0));
  // speed-sensitive steering for digital keys: the lock is limited to what the front tyres can actually use (a touch
  // past the limit at town speeds → progressive understeer, just under it at motorway speeds → a tap is a lane change,
  // never a spin), and the time to full lock grows with speed. Returning to centre is faster than turning in.
  const au0 = Math.abs(v._u);
  const sf = lerp(1, 0.4, smoothstep(3, 50, au0));
  // lock for a target lateral grip use `over` (× mu·g): geometric part wb/u² + the model's own understeer (1/cf − 1/cr)
  const over = hb ? 2.2 : lerp(1.3, 0.85, smoothstep(22, 60, au0));
  const dLim = au0 > 2 ? Math.atan(over * (wb * mu * g9 / (au0 * au0) + (1 / P.cf - 1 / P.cr) * smoothstep(8, 30, au0))) : 9;
  const dMax = Math.max(au0 > 20 ? 0.002 : 0.012, Math.min(s.steer * sf, dLim));
  const dTarget = -clamp(c.steer || 0, -1, 1) * dMax;
  const tFull = s.bike ? lerp(0.1, 0.3, smoothstep(4, 50, au0)) : lerp(0.14, 0.42, smoothstep(4, 55, au0));
  const srate = Math.max(dMax, 0.05) / tFull * (Math.abs(dTarget) > Math.abs(v._delta) && dTarget * v._delta >= 0 ? 1 : 1.8);
  v._delta += clamp(dTarget - v._delta, -srate * dt, srate * dt);
  updateGear(v, dt, thr, v._u);
  // drive: launch force (gear + torque curve) or power limit, whichever is lower; governed at the (tuned / boosted) top speed
  const kE = 1 + 0.12 * lE, kB = boost ? TUNE.boost : 1;
  const vTop = s.maxSpeed * (1 + 0.07 * lE) * (boost ? TUNE.boostTop : 1);
  const A0 = s.accel * kE * kB, Pw = (s.power || s.accel * s.maxSpeed * 0.3) * kE * kB;
  const shiftK = v._shiftT > 0 ? 0.35 : 1, kAero = P.kAero;
  // sub-steps: 120 Hz, and never more than ~0.35 m per step so a 330 km/h car cannot tunnel through a wall
  const n = Math.min(10, Math.max(1, Math.ceil(dt / (1 / 120)), Math.ceil(Math.hypot(v._u, v._vl) * dt / 0.35))), h = dt / n;
  let maxDv = 0, spinAcc = 0, braking = false;
  for (let it = 0; it < n; it++) {
    const u = v._u, vl = v._vl, r = v._r;
    // a little countersteer help: the front wheels lean toward the direction of travel when the tail steps out
    let delta = v._delta;
    if (u > 3 && v.driver != null) {
      const beta = Math.atan2(vl, u), kA = hb ? 0.3 : 0.85;
      delta = clamp(delta + kA * beta * smoothstep(0.05, 0.18, Math.abs(beta)), -s.steer, s.steer);
    }
    const cd = Math.cos(delta), sd = Math.sin(delta), td = Math.tan(delta);
    const tr = clamp(m * v._ax * 0.55 / wb, -m * g9 * 0.25, m * g9 * 0.25);
    const Nf = m * g9 * b / wb - tr, Nr = m * g9 * a / wb + tr;
    let Fx = 0, Fd = 0, spin = 0; braking = false;
    if (thr > 0.02) {
      if (u < -0.4) { Fx += m * s.brake * thr; braking = true; }
      else if (!v.dead) {
        const rp = v._rpmRaw, tq = (0.62 + 0.9 * rp - 0.75 * rp * rp) / 0.89;
        const gov = 1 - smoothstep(0.95 * vTop, 1.012 * vTop, u);
        let F = thr * m * Math.min(A0 * tq * GEARM[Math.max(0, v.gear)], Pw / Math.max(u, 1)) * shiftK * gov;
        const cap = mu * (s.drive === 'AWD' ? m * g9 : s.drive === 'FF' ? Nf : Nr) * 1.55;
        if (F > cap) { spin = clamp((F - cap) / F, 0, 1) * (u < 12 ? 1 : 0.4); F = cap; }
        Fd = s.drive === 'AWD' ? F * 0.6 : F; Fx += F;
      }
    } else if (thr < -0.02) {
      if (u > 0.4) { Fx -= m * Math.min(s.brake * 1.06, mu * g9 * TUNE.brakeMu) * -thr; braking = true; }
      else if (!v.dead && u > -P.revMax) Fx -= -thr * m * Math.min(s.accel, 6) * 0.55 * (1 - clamp(-u / P.revMax, 0, 1));
    }
    if (Math.abs(u) > 0.01) Fx -= Math.sign(u) * (m * (thr > 0.02 ? 0.1 : 0.8) + m * kAero * u * u);
    if (hb && Math.abs(u) > 0.3) Fx -= Math.sign(u) * m * 3.2;
    const uu = Math.max(Math.abs(u), 0.6);
    const muR = mu * (hb ? TUNE.hbGrip : 1);
    // drive force uses up rear grip: planted cars push wide, sport cars' tails step out progressively under power
    // (past ~10° of slip the loss fades out again, like a driver feathering the throttle: the slide holds, it does not spin)
    const bt = Math.abs(Math.atan2(vl, Math.max(Math.abs(u), 1)));
    const util = clamp(Fd / Math.max(1, muR * Nr), 0, hb ? 0.92 : P.lmax) * (s.drive === 'FF' ? 0.2 : hb ? 1 : P.loose * (1 - smoothstep(TUNE.gov0, TUNE.gov1, bt)));
    const muRl = muR * Math.sqrt(1 - util * util);
    const vfl = vl + a * r;
    const af = -Math.atan2(vfl * cd - u * sd, Math.max(Math.abs(u * cd + vfl * sd), 0.6)), ar = -Math.atan2(vl - b * r, uu);
    const Fyf = mu * Nf * Math.tanh(P.cf * af), Fyr = muRl * Nr * Math.tanh(P.cr * ar);
    // w: 0 = slow and rolling true (kinematic steering), 1 = full tyre dynamics (speed, or sliding sideways)
    const w = Math.max(u > 0 ? smoothstep(2.0, 6.0, u) : 0, smoothstep(TUNE.sv0, TUNE.sv1, Math.abs(vl)));
    const du = (Fx - Fyf * sd * w) / m + vl * r;      // (no fake cornering drag while parking / reversing)
    const dvl = (Fyf * cd + Fyr) / m - u * r;
    const dr = (a * Fyf * cd - b * Fyr) / Iz;
    let uN = u + du * h, vlN = vl + dvl * h, rN = r + dr * h;
    if (w < 1) { const rK = uN * td / wb; rN = lerp(rK, rN, w); vlN = lerp(vl * Math.exp(-8 * h), vlN, w); }
    if (!hb) vlN *= Math.exp(-0.35 * h);
    if ((braking || Math.abs(thr) <= 0.02 || hb) && u !== 0 && Math.sign(uN) !== Math.sign(u)) uN = 0;
    if (Math.abs(thr) <= 0.02 && Math.abs(uN) < 0.06) uN = 0;
    v._u = uN; v._vl = vlN; v._r = clamp(rN, -4, 4);
    v.yaw += v._r * h;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    v.pos.x += (fx * uN + fz * vlN) * h; v.pos.z += (fz * uN - fx * vlN) * h;
    const kk = 1 - Math.exp(-10 * h);
    v._ax += (du - v._ax) * kk; v._ay += (dvl + uN * v._r - v._ay) * kk;
    spinAcc = Math.max(spinAcc, spin);
    const dv = collideStatic(v, h); if (dv > maxDv) maxDv = dv;
  }
  v._spin = spinAcc;
  // derived outputs
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  v.speed = v._u; v.vel.set(fx * v._u + fz * v._vl, 0, fz * v._u - fx * v._vl);
  v.braking = braking || (thr < -0.05 && v._u > 0.3);
  let sl = clamp((Math.abs(v._vl) - 0.7) / 3.5, 0, 1);
  sl = Math.max(sl, spinAcc * 0.95);
  if (hb && Math.abs(v._u) > 3) sl = Math.max(sl, 0.5 + 0.3 * clamp(Math.abs(v._u) / 15, 0, 1));
  if (v.braking && thr < -0.9 && v._u > 16) sl = Math.max(sl, 0.2);
  v.slip = damp(v.slip, sl, 14, dt);
  // crash
  if (maxDv > 2) {
    if (G.time - v._crashT > 0.25 || maxDv > v._lastImp * 1.5) {
      v._crashT = G.time; v._lastImp = maxDv;
      G.emit('crash', { vehicle: v, other: null, impulse: maxDv, x: v.pos.x, z: v.pos.z });
    }
    if (maxDv > 3.5) v.damage(Math.min((maxDv - 3.5) * 1.8 * P.frag, v.driver === 'player' ? TUNE.hitCap : 999));
    v._pitchV += clamp(maxDv * 0.025, 0, 0.5) * (Math.random() < 0.5 ? 1 : -1); v._rollV += (Math.random() - 0.5) * maxDv * 0.03;
  }
  // rest → sleep for driverless cars
  if (v.driver == null && Math.abs(v._u) < 0.05 && Math.abs(v._vl) < 0.05) { v._rest += dt; if (v._rest > 1.5) { v._sleep = true; v._u = v._vl = v._r = 0; } }
  else v._rest = 0;
}

function kinematicDerive(v, dt) {
  if (dt <= 0) return;
  const dx = v.pos.x - v._px, dz = v.pos.z - v._pz;
  if (dx * dx + dz * dz > 400) { v.vel.set(0, 0, 0); v._yr = 0; }
  else { v.vel.set(dx / dt, 0, dz / dt); v._yr = damp(v._yr, angleDiff(v._pyaw, v.yaw) / dt, 12, dt); }
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  if (v.speed === v._spW) v.speed = v.vel.x * fx + v.vel.z * fz;   // owner did not write a speed this frame: derive it
  v._spW = v.speed;
  const sp = v.speed, acc = clamp((sp - v._pspeed) / dt, -14, 10);
  v._ax = damp(v._ax, acc, 8, dt); v._ay = damp(v._ay, sp * v._yr, 8, dt);
  v._u = sp; v._vl = 0; v._r = v._yr;
  v.braking = v._ax < -1.2 || (Math.abs(sp) < 0.15 && v.driver != null);
  v.slip = 0; v._spin = 0;
  v._delta = damp(v._delta, clamp(Math.atan(v._yr * v.spec.wb / Math.max(Math.abs(sp), 1.5)), -0.6, 0.6), 10, dt);
  updateGear(v, dt, sp < -0.3 ? -0.5 : v._ax > 0.3 ? 0.6 : 0.1, sp);   // reversing traffic shows its reverse lamps
}

function worldVelX(v) { return v.kinematic ? v.vel.x : Math.sin(v.yaw) * v._u + Math.cos(v.yaw) * v._vl; }
function worldVelZ(v) { return v.kinematic ? v.vel.z : Math.cos(v.yaw) * v._u - Math.sin(v.yaw) * v._vl; }
function setWorldVel(v, wx, wz) { const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw); v._u = wx * fx + wz * fz; v._vl = wx * fz - wz * fx; v.speed = v._u; v.vel.set(wx, 0, wz); }

function collidePairs() {
  const V = G.vehicles, n = V.length;
  for (let i = 0; i < n; i++) {
    const v = V[i]; if (v.removed) continue;
    const off = Math.max(0, v.halfL - v.halfW), fx = Math.sin(v.yaw) * off, fz = Math.cos(v.yaw) * off, cc = v._cc;
    cc[0] = v.pos.x - fx; cc[1] = v.pos.z - fz; cc[2] = v.pos.x; cc[3] = v.pos.z; cc[4] = v.pos.x + fx; cc[5] = v.pos.z + fz;
  }
  for (let i = 0; i < n; i++) {
    const A = V[i]; if (A.removed) continue;
    const aD = isDyn(A);
    for (let j = i + 1; j < n; j++) {
      const B = V[j]; if (B.removed) continue;
      const bD = isDyn(B);
      if (!aD && !bD) continue;
      const X = aD ? A : B, Y = aD ? B : A;
      const dx = X.pos.x - Y.pos.x, dz = X.pos.z - Y.pos.z, rr = X.radius + Y.radius;
      if (dx * dx + dz * dz > rr * rr) continue;
      const rX = X.halfW + 0.02, rY = Y.halfW + 0.02, rs = rX + rY;
      let best = 0, bnx = 0, bnz = 0, bp = 0;
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) {
        const ex = X._cc[p * 2] - Y._cc[q * 2], ez = X._cc[p * 2 + 1] - Y._cc[q * 2 + 1], d2 = ex * ex + ez * ez;
        if (d2 >= rs * rs) continue;
        const d = Math.sqrt(d2), pen = rs - d;
        if (pen > best) { best = pen; bp = p; if (d > 1e-5) { bnx = ex / d; bnz = ez / d; } else { bnx = 1; bnz = 0; } }
      }
      if (best <= 0) continue;
      if (Y.parked) { Y.parked = false; Y._sleep = false; Y._rest = 0; }
      if (Y._sleep) { Y._sleep = false; Y._rest = 0; }
      const yMov = isDyn(Y), mX = X.spec.mass, mY = Y.spec.mass;
      if (yMov) { const tX = best * mY / (mX + mY); X.pos.x += bnx * tX; X.pos.z += bnz * tX; Y.pos.x -= bnx * (best - tX); Y.pos.z -= bnz * (best - tX); }
      else { X.pos.x += bnx * best; X.pos.z += bnz * best; }
      const cpx = X._cc[bp * 2] - bnx * rX, cpz = X._cc[bp * 2 + 1] - bnz * rX;
      const rXx = cpx - X.pos.x, rXz = cpz - X.pos.z, rYx = cpx - Y.pos.x, rYz = cpz - Y.pos.z;
      let vXx = worldVelX(X), vXz = worldVelZ(X), vYx = worldVelX(Y), vYz = worldVelZ(Y);
      const oX = X._r, oY = Y.kinematic ? Y._yr : Y._r;
      const vn = (vXx + oX * rXz - (vYx + oY * rYz)) * bnx + (vXz - oX * rXx - (vYz - oY * rYx)) * bnz;
      if (vn >= 0) continue;
      const crX = rXz * bnx - rXx * bnz, crY = rYz * bnx - rYx * bnz;
      const inv = 1 / mX + crX * crX / X._P.Iz + (yMov ? 1 / mY + crY * crY / Y._P.Iz : 1 / (mY * 2));
      const jj = -(1 + 0.2) * vn / inv;
      vXx += jj * bnx / mX; vXz += jj * bnz / mX; X._r = clamp(X._r + jj * crX / X._P.Iz * 0.7, -3.5, 3.5);
      setWorldVel(X, vXx, vXz);
      if (yMov) { vYx -= jj * bnx / mY; vYz -= jj * bnz / mY; Y._r = clamp(Y._r - jj * crY / Y._P.Iz * 0.7, -3.5, 3.5); setWorldVel(Y, vYx, vYz); }
      const imp = -vn;
      if (imp > 3.5) {
        const capX = X.driver === 'player' ? TUNE.hitCap : 999, capY = Y.driver === 'player' ? TUNE.hitCap : 999;
        X.damage(Math.min(capX, (imp - 3.5) * 2.0 * (mY / (mX + mY)) * X._P.frag));
        Y.damage(Math.min(capY, (imp - 3.5) * 2.0 * (mX / (mX + mY)) * Y._P.frag));
        if (imp > 6) sparks(cpx, Math.max(X.pos.y, Y.pos.y) + 0.45, cpz, bnx, bnz, imp * 0.6);
        X._pitchV += clamp(imp * 0.02, 0, 0.4) * (Math.random() < 0.5 ? 1 : -1);
      }
      if (imp > 2 && (G.time - X._crashT > 0.25 || imp > X._lastImp * 1.5)) {
        X._crashT = G.time; X._lastImp = imp;
        G.emit('crash', { vehicle: X, other: Y, impulse: imp, x: cpx, z: cpz });
      }
    }
  }
}

// ───────────────────────── per-frame visuals ─────────────────────────
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v3 = new THREE.Vector3(), _v3b = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1), _sc = new THREE.Vector3(), _mB = new THREE.Matrix4(), _mW = new THREE.Matrix4(), _mL = new THREE.Matrix4(), _mT = new THREE.Matrix4();
const _col = new THREE.Color(), _uv = new THREE.Vector2(), _v2 = new THREE.Vector2();
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sphere = new THREE.Sphere();

function terrain(v, dt) {
  const s = v.spec, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), a = s.wb / 2, t = Math.max(0.3, TYPES[v.type].track / 2);
  const px = v.pos.x, pz = v.pos.z;
  const hFL = groundY(px + fx * a + fz * t, pz + fz * a - fx * t), hFR = groundY(px + fx * a - fz * t, pz + fz * a + fx * t);
  const hRL = groundY(px - fx * a + fz * t, pz - fz * a - fx * t), hRR = groundY(px - fx * a - fz * t, pz - fz * a + fx * t);
  const hf = (hFL + hFR) / 2, hr = (hRL + hRR) / 2;
  // kerb bump: an axle stepping up / down a kerb kicks the body (nose up on the way up) and costs a little speed
  if (Number.isNaN(v._hf)) { v._hf = hf; v._hr = hr; }
  const dF = hf - v._hf, dR = hr - v._hr, au = Math.abs(v._u);
  if ((dF > 0.05 || dF < -0.05 || dR > 0.05 || dR < -0.05) && au > 1) {
    const k = 4 * clamp(au / 8, 0.3, 1.2);
    v._pitchV += (-dF + dR * 0.7) * k;   // front axle up → nose up, rear axle up → nose down, either way of travel
    v._rollV += (Math.random() - 0.5) * (Math.abs(dF) + Math.abs(dR)) * k * 0.5;
    if (dF > 0.05 || dR > 0.05) v._u *= 1 - 0.035 * clamp(au / 15, 0, 1);
  }
  v._hf = hf; v._hr = hr;
  v._gy = damp(v._gy, (hf + hr) / 2, hf + hr > 2 * v._gy ? 22 : 16, dt);
  v._tp = damp(v._tp, (hr - hf) / s.wb, 14, dt);
  v._tr = s.bike ? 0 : damp(v._tr, ((hFL + hRL) - (hFR + hRR)) / (4 * t), 14, dt);
  v.pos.y = v._gy;
}

function visuals(dt) {
  const cam = G.camera, night = G.env.night ?? 1, ns = smoothstep(0.12, 0.6, night), t = G.time;
  U.off.value = lerp(0.32, 0.07, ns); U.offH.value = lerp(0.72, 0.09, ns); U.time.value = t;
  if (G.renderer && cam) {
    G.renderer.getDrawingBufferSize(_v2);
    U.scale.value = _v2.y / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov || 60) / 2));
  }
  // reflections: bind the scene env map ourselves and scale it (night env is dim); wet paint gets glossier
  const envT = G.scene.environment || null, envI = G.scene.environmentIntensity ?? 1, wet = G.env.wet || 0;
  for (const [m, kd, kn] of ENVK) {
    if (m.envMap !== envT) { const re = !m.envMap !== !envT; m.envMap = envT; if (re) m.needsUpdate = true; }
    m.envMapIntensity = envI * lerp(kd, kn, ns);
  }
  MAT.paint.roughness = 0.3 - 0.1 * wet; MAT.paint.clearcoatRoughness = 0.05 - 0.03 * wet;
  const fog = G.scene.fog; U.fog.value = fog ? (fog.isFogExp2 ? fog.density : 1.5 / Math.max(1, fog.far)) : 0;
  const blink = (t % 0.667) < 0.36;           // indicators ~1.5 Hz
  const sirenPh = (t * 1.9) % 1;
  const bA = (sirenPh < 0.1 || (sirenPh > 0.18 && sirenPh < 0.28)) ? 1 : 0, bB = ((sirenPh > 0.5 && sirenPh < 0.6) || (sirenPh > 0.68 && sirenPh < 0.78)) ? 1 : 0;
  const cx = cam ? cam.position.x : 0, cz = cam ? cam.position.z : 0;
  if (cam) { _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _frustum.setFromProjectionMatrix(_pm); }
  for (const k in TYPES) { TYPES[k].n = 0; TYPES[k].nd = 0; TYPES[k].nr = 0; }
  let nWheel = 0, nPlate = 0, nPool = 0, nCal = 0, nDent = 0, nCrack = 0, nFar = 0;
  for (const d in RIMS) RIMS[d].userData.n = 0;
  glow.n = 0;
  const pv = G.player && G.player.inVehicle;
  let spotOn = false;
  const smokeLight = lerp(1, 0.38, ns);
  for (let vi = 0; vi < G.vehicles.length; vi++) {
    const v = G.vehicles[vi];
    if (v.removed) continue;
    const T = TYPES[v.type], s = v.spec;
    // suspension + body motion (all cars, cheap)
    if (dt > 0) {
      const tRoll = clamp(v._ay * 0.0048 * v._P.roll, -0.07, 0.07), tPitch = clamp(-v._ax * 0.0042 * v._P.pitch, -0.055, 0.055);
      v._rollV += ((tRoll - v._roll) * 110 - v._rollV * 13) * dt; v._roll += v._rollV * dt;
      v._pitchV += ((tPitch - v._pitch) * 120 - v._pitchV * 14) * dt; v._pitch += v._pitchV * dt;
      if (s.bike) {   // bikes lean into the turn (visual), stand up when slow, rest on the side stand when parked empty
        const au = Math.abs(v._u), ridden = v.driver != null || v.kinematic;
        let tl = 0;
        if (!ridden && au < 0.5) tl = 0.2;
        else if (au > 2) tl = clamp(Math.atan(v._ay / g9), -0.66, 0.66) * smoothstep(2, 7, au);
        v.lean = damp(v.lean || 0, tl, ridden ? 7 : 2.5, dt);
      }
      if (v._heave || v._heaveV) {   // round 3: someone landed on it — sink on the springs and settle
        v._heaveV = (v._heaveV || 0) + (-(v._heave || 0) * 150 - (v._heaveV || 0) * 11) * dt; v._heave = clamp((v._heave || 0) + v._heaveV * dt, -0.05, 0.12);
        if (!(v._heave === v._heave) || !(v._heaveV === v._heaveV)) { v._heave = 0; v._heaveV = 0; }
        if (Math.abs(v._heave) < 1e-4 && Math.abs(v._heaveV) < 1e-3) { v._heave = 0; v._heaveV = 0; }
      }
      if (isDyn(v) && !v._sleep) terrain(v, dt);
      else if (v.kinematic) { v._gy = v.pos.y; v._tp = damp(v._tp, 0, 8, dt); v._tr = damp(v._tr, 0, 8, dt); }
      const wF = v._u / s.wr;
      v._spinF += wF * dt;
      v._spinR += (v.controls.handbrake && isDyn(v) ? 0 : (v._u + v._spin * 14) / s.wr) * dt;
      if (v._spinF > 1e4 || v._spinF < -1e4) v._spinF %= 6.283185; if (v._spinR > 1e4 || v._spinR < -1e4) v._spinR %= 6.283185;
    }
    v.group.rotation.y = v.yaw;
    if (!v.group.visible) continue;
    // lamp state
    const drv = v.driver != null || v.kinematic;
    if ((v.dead || v.health < 22) && drv && !v.hazard) { v.hazard = true; v._deadHaz = true; }
    const lit = v.lightsOn && drv && !v.dead;
    const head = lit ? 3.0 * ns : 0;
    let tail = lit ? 1.7 * ns : 0;                                   // deep red so tone mapping keeps it red, not pink
    if (v.braking && !v.dead && drv) tail = Math.max(tail, 4.2);
    const rev = !v.dead && v.gear === -1 && v._u < -0.1 ? 3.0 : 0;
    const ind = blink ? 3.4 : 0;
    const iL = (v.signal < 0 || v.hazard) ? ind : 0, iR = (v.signal > 0 || v.hazard) ? ind : 0;
    const beaconA = v.siren && !v.dead ? 6 * bA : 0, beaconB = v.siren && !v.dead ? 6 * bB : 0;
    let sign = 0;
    if (v.type === 'taxi' && !v.dead && v.vacant !== false) sign = 2.4 * (0.35 + 0.65 * ns);
    if (v.type === 'bus' && !v.dead && drv) sign = 2.2 * (0.4 + 0.6 * ns);
    else if (v.type !== 'taxi' && drv && !v.dead) sign = 2.6;     // daytime running strips
    const L = v._lamp; L[0] = head; L[1] = tail; L[2] = rev; L[3] = iL; L[4] = iR; L[5] = beaconA; L[6] = beaconB; L[7] = sign;
    // smoke / fire / tyres need a world position even off-screen? only near the camera
    const dxc = v.pos.x - cx, dzc = v.pos.z - cz, d2 = dxc * dxc + dzc * dzc;
    if (d2 > 330 * 330) continue;
    _sphere.center.set(v.pos.x, v.pos.y + 1, v.pos.z); _sphere.radius = v.radius + 4;
    const onScreen = !cam || d2 < 40 * 40 || _frustum.intersectsSphere(_sphere);
    // matrices
    const bl = s.bike ? -(v.lean || 0) : 0;
    _e.set(v._tp + v._pitch, v.yaw, s.bike ? bl : v._tr + v._roll, 'YXZ'); _q.setFromEuler(_e);
    if (v._heave) { _vH.copy(v.pos); _vH.y -= v._heave; _mB.compose(_vH, _q, _one); } else _mB.compose(v.pos, _q, _one);
    _e.set(v._tp, v.yaw, s.bike ? bl : v._tr, 'YXZ'); _q.setFromEuler(_e); _mW.compose(v.pos, _q, _one);
    // effects (emitted even when just off-screen so they are there when the camera turns)
    if (dt > 0 && d2 < 150 * 150) {
      if (v.health < 50) {
        v._smokeT -= dt;
        if (v._smokeT <= 0) {
          const hp = v.health, black = hp < 20;
          v._smokeT = black ? 0.075 : lerp(0.08, 0.24, (hp - 20) / 30);
          _v3.copy(T.eng).applyMatrix4(_mB);
          const g = (black ? 0.05 : 0.5) * smokeLight;
          smoke.emit(_v3.x + (Math.random() - 0.5) * 0.4, _v3.y, _v3.z + (Math.random() - 0.5) * 0.4,
            v.vel.x * 0.4 + (Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 0.8, v.vel.z * 0.4 + (Math.random() - 0.5) * 0.6,
            black ? 2.8 : 2.2, 0.45, black ? 2.8 : 2.3, g, g, g * 1.04, black ? 0.75 : 0.42, 0.9);
          if (black && Math.random() < 0.85) for (let k = 0; k < 2; k++) {
            fire.emit(_v3.x + (Math.random() - 0.5) * 0.5, _v3.y + 0.05, _v3.z + (Math.random() - 0.5) * 0.5,
              v.vel.x * 0.6, 1.4 + Math.random(), v.vel.z * 0.6, 0.3 + Math.random() * 0.25, 0.55, 0.12, 3.2, 1.25, 0.32, 1, 2);
          }
        }
      }
      if (isDyn(v) && !v._sleep && v.slip > 0.36 && Math.abs(v._u) > 1.5) {
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), rz = T.wheels[T.bike ? 1 : 2].z, tw = T.track / 2, nW = T.bike ? 1 : 2;
        for (let w = 0; w < nW; w++) {
          const sd = w === 0 ? 1 : -1, wx = v.pos.x + fx * rz + fz * tw * sd, wz = v.pos.z + fz * rz - fx * tw * sd;
          skid.add(v, w, wx, groundY(wx, wz) + 0.012, wz, clamp((v.slip - 0.3) * 1.6, 0.2, 1));
        }
        v._tyreT -= dt;
        if (v.slip > 0.45 && v._tyreT <= 0) {
          const hard = smoothstep(0.55, 0.9, v.slip) * smoothstep(6, 18, Math.abs(v._u) + Math.abs(v._vl));   // big drifts: thicker, longer smoke
          v._tyreT = lerp(0.04, 0.025, hard);
          for (let w = 0; w < nW; w++) {
            const sd = w === 0 ? 1 : -1, wx = v.pos.x + fx * rz + fz * tw * sd, wz = v.pos.z + fz * rz - fx * tw * sd, g = 0.78 * smokeLight;
            smoke.emit(wx, v.pos.y + 0.25, wz, v.vel.x * 0.25 + (Math.random() - 0.5), 0.4 + Math.random() * 0.4, v.vel.z * 0.25 + (Math.random() - 0.5),
              1.5 + Math.random() * 0.6 + hard * 1.2, 0.6, 3.4 + hard * 1.8, g, g, g * 1.03, (0.32 + 0.16 * hard) * v.slip, 1.6 - hard * 0.5);
          }
        }
      } else { v._skOn[0] = 0; v._skOn[1] = 0; }
      // nitro: blue-white flame jets from the exhausts
      if (v.boosting && T.exh.length) {
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), k0 = v._boostT < 0.25 ? 1.6 : 1;
        for (const p of T.exh) {
          _v3.copy(p).applyMatrix4(_mB);
          for (let q = 0; q < 2; q++) {
            const sp = 5 + Math.random() * 4;
            fire.emit(_v3.x, _v3.y, _v3.z, v.vel.x * 0.85 - fx * sp + (Math.random() - 0.5) * 0.6, (Math.random() - 0.3) * 0.5, v.vel.z * 0.85 - fz * sp + (Math.random() - 0.5) * 0.6,
              0.06 + Math.random() * 0.06, 0.16 * k0, 0.04, 0.4, 0.7, 2.4, 0.8, 0.5);
          }
        }
      }
      // wet road at speed: spray thrown up behind the rear wheels
      const au = Math.abs(v._u);
      if (wet > 0.25 && au > 14 && d2 < 80 * 80) {
        v._sprayT = (v._sprayT || 0) - dt;
        if (v._sprayT <= 0) {
          v._sprayT = lerp(0.06, 0.022, smoothstep(14, 50, au)) * (G.quality.level === 'low' ? 2 : 1);
          const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), rz = T.wheels[T.bike ? 1 : 2].z - s.wr, tw = T.track / 2, nW = T.bike ? 1 : 2;
          const g = 0.62 * smokeLight, al = 0.13 * wet * smoothstep(14, 35, au);
          for (let w = 0; w < nW; w++) {
            const sd = w === 0 ? 1 : -1, wx = v.pos.x + fx * rz + fz * tw * sd, wz = v.pos.z + fz * rz - fx * tw * sd;
            smoke.emit(wx, v.pos.y + 0.18, wz, v.vel.x * 0.45 + (Math.random() - 0.5) * 1.5 + fz * sd * 0.8, 0.5 + Math.random() * 0.7, v.vel.z * 0.45 + (Math.random() - 0.5) * 1.5 - fx * sd * 0.8,
              0.45 + Math.random() * 0.3, 0.5, 2.6, g, g * 1.02, g * 1.06, al, 2.2);
          }
        }
      }
    }
    if (!onScreen) continue;
    // instances
    const i = T.n; if (i >= MAXI) continue; T.n++;
    T.body.setMatrixAt(i, _mB);
    const dmg = 1 - v.health / 100;
    const sootK = v.dead ? 0.7 : dmg * dmg * 0.55;
    _col.copy(v._lin).lerp(SOOT, sootK);
    T.body.setColorAt(i, _col);
    if (v._tone) { _col.copy(v._tone).lerp(SOOT, sootK); T.iTone.setXYZ(i, _col.r, _col.g, _col.b); } else T.iTone.setXYZ(i, _col.r, _col.g, _col.b);
    T.iFin.setX(i, v.finish || 0);
    // glass crazes milky as the car is wrecked
    const gd = v.dead ? 1 : Math.max(clamp((62 - v.health) / 62, 0, 1), v._glassK || 0), gk = 1 + 22 * gd * gd;
    T.glass.setColorAt(i, _col.setRGB(gk, gk, gk * 0.97));
    T.iLampA.setXYZW(i, L[0], L[1], L[2], L[3]); T.iLampB.setXYZW(i, L[4], L[5], L[6], L[7]);
    if (d2 < 90 * 90) T.detail.setMatrixAt(T.nd++, _mB);
    if (v.dents && dentMesh && d2 < 70 * 70) for (let k = 0; k < v.dents.length; k++) {   // round 3: dents + cracked glass
      const dd = v.dents[k], M3 = dd.crack ? crackMesh : dentMesh;
      if (dd.crack ? nCrack >= DECAL_MAX : nDent >= DECAL_MAX) continue;
      _mT.multiplyMatrices(_mB, dd.m); M3.setMatrixAt(dd.crack ? nCrack++ : nDent++, _mT);
    }
    if (T.rider && (v.driver === 'ai' || v.driver === 'police')) { T.rider.setColorAt(T.nr, T.jackets[(v.plate | 0) % T.jackets.length]); T.rider.setMatrixAt(T.nr++, _mB); }
    // wheels
    const nWh = T.wheels.length;
    const farW = v._farW = d2 > (v._farW ? WHEEL_NEAR * WHEEL_NEAR : WHEEL_FAR * WHEEL_FAR);
    if (farW) { if (nFar + nWh <= MAXV * 4) for (let w = 0; w < nWh; w++) {   // round 3.1: far wheels
      const wh = T.wheels[w], spin = wh.front ? v._spinF : v._spinR;
      _e.set(wh.side > 0 ? spin : -spin, (wh.front ? v._delta : 0) + (wh.side > 0 ? 0 : Math.PI), 0, 'YXZ'); _q.setFromEuler(_e);
      _mL.compose(_v3.set(wh.x, wh.y, wh.z), _q, _sc.set(T.bike ? s.wr * 0.5 : s.wr, s.wr, s.wr));
      _mT.multiplyMatrices(_mW, _mL);
      tyreFar.setMatrixAt(nFar, _mT); rimFar.setMatrixAt(nFar, _mT); rimFar.setColorAt(nFar, T.rim); nFar++;
    } } else
    if (nWheel + nWh <= MAXV * 4) for (let w = 0; w < nWh; w++) {
      const wh = T.wheels[w], spin = wh.front ? v._spinF : v._spinR;
      _e.set(wh.side > 0 ? spin : -spin, (wh.front ? v._delta : 0) + (wh.side > 0 ? 0 : Math.PI), 0, 'YXZ'); _q.setFromEuler(_e);
      _mL.compose(_v3.set(wh.x, wh.y, wh.z), _q, _sc.set(T.bike ? s.wr * 0.5 : s.wr, s.wr, s.wr));
      _mT.multiplyMatrices(_mW, _mL);
      tyreMesh.setMatrixAt(nWheel, _mT); nWheel++;
      const rm = T.rimM, ri = rm.userData.n++; rm.setMatrixAt(ri, _mT); rm.setColorAt(ri, T.rim);
      if (!T.bike && T.rimM !== RIMS.steel && d2 < 45 * 45 && nCal < MAXV * 4) {   // caliper: steers but does not spin
        _e.set(0, (wh.front ? v._delta : 0) + (wh.side > 0 ? 0 : Math.PI), 0, 'YXZ'); _q.setFromEuler(_e);
        _mL.compose(_v3.set(wh.x, wh.y, wh.z), _q, _sc.set(s.wr, s.wr, s.wr)); _mT.multiplyMatrices(_mW, _mL);
        caliperMesh.setMatrixAt(nCal, _mT); caliperMesh.setColorAt(nCal, T.cal || CAL_GREY); nCal++;
      }
    }
    // plates + decals
    if (d2 < 130 * 130) for (const p of T.plates) {
      if (nPlate >= MAXV * 4) break;
      _mT.multiplyMatrices(_mB, p.m); plateMesh.setMatrixAt(nPlate, _mT);
      if (p.kind === 3 && v.plate % 3 === 0) continue;   // a third of the vans are plain white
      cellUV(p.kind === 0 ? v.plate : p.kind === 1 ? PL.decalPolice : p.kind === 2 ? PL.decalTaxi : p.kind === 3 ? 62 : 63, _uv); plateCell.setXY(nPlate, _uv.x, _uv.y); nPlate++;
    }
    // light pools on the road + glow sprites
    if (d2 < 220 * 220) {
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), gy = v._gy + 0.025, pf = 1 - smoothstep(110 * 110, 215 * 215, d2);
      if (head > 0.05 && nPool < MAXV * 2) {
        const k = head / 3.0 * (v === pv ? 0.4 : 1) * pf;
        _q.setFromAxisAngle(_v3b.set(0, 1, 0), v.yaw);
        _mT.compose(_v3.set(v.pos.x + fx * T.pool.front, gy, v.pos.z + fz * T.pool.front), _q, _sc.set(Math.max(s.wid, 1.3) * 2.1, 1, 10.5));
        poolMesh.setMatrixAt(nPool, _mT); poolMesh.setColorAt(nPool, _col.setRGB(0.2 * k, 0.18 * k, 0.145 * k)); nPool++;
      }
      if (tail > 0.05 && nPool < MAXV * 2) {
        const k = Math.min(1.2, tail / 3.6) * pf;
        _q.setFromAxisAngle(_v3b.set(0, 1, 0), v.yaw + Math.PI);
        _mT.compose(_v3.set(v.pos.x + fx * T.pool.rear, gy, v.pos.z + fz * T.pool.rear), _q, _sc.set(Math.max(s.wid, 1.0) * 1.5, 1, 2.6));
        poolMesh.setMatrixAt(nPool, _mT); poolMesh.setColorAt(nPool, _col.setRGB(0.2 * k, 0.012 * k, 0.008 * k)); nPool++;
      }
      const gl = T.glow, near = d2 < 160 * 160;
      if (head > 0.05) for (const p of gl.head) { _v3.copy(p).applyMatrix4(_mB); const k = head / 3.0; glow.add(_v3.x, _v3.y, _v3.z, 0.55, 0.5 * k, 0.46 * k, 0.4 * k, 1); }
      if (tail > 0.05) for (const p of gl.tail) { _v3.copy(p).applyMatrix4(_mB); const k = tail / 3.6; glow.add(_v3.x, _v3.y, _v3.z, v.braking ? 0.78 : 0.5, 1.1 * k, 0.03 * k, 0.015 * k, 1); }
      if (tail > 0.05 && gl.stop && v.braking) { _v3.copy(gl.stop).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.5, 1.2, 0.05, 0.03, 1); }
      if (near) {
        if (iL > 0) { _v3.copy(gl.indF[0]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.42, 1.6, 0.75, 0.12, 1); _v3.copy(gl.indB[0]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.42, 1.6, 0.75, 0.12, 1); }
        if (iR > 0) { _v3.copy(gl.indF[1]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.42, 1.6, 0.75, 0.12, 1); _v3.copy(gl.indB[1]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.42, 1.6, 0.75, 0.12, 1); }
        if (rev > 0) for (const p of gl.rev) { _v3.copy(p).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.42, 0.9, 0.92, 1.0, 1); }
        if (sign > 0 && gl.sign) { _v3.copy(gl.sign).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 0.75, 0.55 * ns, 0.45 * ns, 0.28 * ns, 1); }
      }
      // long-exposure tail-light streaks at very high speed (dynamic cars only: the player, police, wrecks in motion)
      if (tail > 0.05 && !v.kinematic && Math.abs(v._u) > 30 && d2 < 120 * 120) {
        const k = smoothstep(30, 70, Math.abs(v._u)) * tail / 3.6, vx = v.vel.x, vz = v.vel.z, vm = Math.max(1, Math.hypot(vx, vz));
        for (const p of gl.tail) {
          _v3.copy(p).applyMatrix4(_mB);
          for (let q = 1; q <= 5; q++) {
            const o = q * 0.045 * vm * 0.1, f = (1 - q / 6) * k;
            glow.add(_v3.x - vx / vm * o * 4, _v3.y, _v3.z - vz / vm * o * 4, 0.42 - q * 0.04, 0.9 * f, 0.02 * f, 0.012 * f, 1);
          }
        }
      }
      if (v.boosting) for (const p of T.exh) {   // nitro jet: white-hot core, shock diamonds, blue cone fading to violet
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), fl = 0.8 + 0.4 * Math.random(), len = (0.75 + 0.5 * (G.fx ? G.fx.boost : 1)) * fl * (T.bike ? 0.7 : 1);
        _v3.copy(p).applyMatrix4(_mB);
        glow.add(_v3.x, _v3.y, _v3.z, 0.3, 1.5, 1.6, 2.2, 1);
        for (let q = 1; q <= 7; q++) {
          const u = q / 7, o = u * len, dia = (q & 1) ? 1.3 : 0.75, w = 1 - u;
          glow.add(_v3.x - fx * o, _v3.y + u * 0.015, _v3.z - fz * o, 0.26 + 0.1 * u, (0.22 * w + 0.12 * u * u) * dia, (0.5 * w + 0.03) * dia, (1.7 - 0.9 * u) * w * dia, 1);
        }
        if (v._boostT < 0.3) glow.add(_v3.x - fx * 0.15, _v3.y, _v3.z - fz * 0.15, 0.55 * (1 - v._boostT / 0.3), 1.8, 0.7, 0.18, 1);   // ignition pop
      }
      if (beaconA > 0 && gl.beacon[0]) { _v3.copy(gl.beacon[0]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 2.4, 3.0, 0.12, 0.08, 1); }
      if (beaconB > 0 && gl.beacon[1]) { _v3.copy(gl.beacon[1]).applyMatrix4(_mB); glow.add(_v3.x, _v3.y, _v3.z, 2.4, 3.0, 0.12, 0.08, 1); }
    }
    // the player's real headlights
    if (v === pv && head > 0.05 && T.glow.head.length >= 1) {
      spotOn = true;
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      for (let k = 0; k < 2; k++) {
        const sl = spots[k];
        sl.position.copy(T.glow.head[k % T.glow.head.length]).applyMatrix4(_mB);
        const sd = k === 0 ? 1 : -1;
        sl.target.position.set(v.pos.x + fx * 24 + fz * 1.6 * sd, v._gy, v.pos.z + fz * 24 - fx * 1.6 * sd);
        sl.target.updateMatrixWorld();
        sl.intensity = 46 * (head / 3.0);
      }
    }
  }
  if (!spotOn) for (const sl of spots) sl.intensity = 0;
  // flush instance buffers
  for (const k in TYPES) {
    const T = TYPES[k], n = T.n, vis = n > 0;
    T.body.count = T.glass.count = T.trim.count = T.lamp.count = n;
    T.body.visible = T.glass.visible = T.trim.visible = T.lamp.visible = vis;
    T.detail.count = T.nd; T.detail.visible = T.nd > 0;
    if (T.rider) { T.rider.count = T.nr; T.rider.visible = T.nr > 0; if (T.nr > 0) { T.rider.instanceMatrix.needsUpdate = true; T.rider.instanceColor.needsUpdate = true; } }
    if (vis) { T.body.instanceMatrix.needsUpdate = true; T.body.instanceColor.needsUpdate = true; T.iLampA.needsUpdate = true; T.iLampB.needsUpdate = true;
      T.iTone.needsUpdate = true; T.iFin.needsUpdate = true; T.glass.instanceColor.needsUpdate = true; }
    if (T.nd > 0) T.detail.instanceMatrix.needsUpdate = true;
  }
  tyreMesh.count = nWheel; tyreMesh.visible = nWheel > 0;
  if (nWheel) tyreMesh.instanceMatrix.needsUpdate = true;
  tyreFar.count = rimFar.count = nFar; tyreFar.visible = rimFar.visible = nFar > 0;
  if (nFar) { tyreFar.instanceMatrix.needsUpdate = true; rimFar.instanceMatrix.needsUpdate = true; rimFar.instanceColor.needsUpdate = true; }
  for (const d in RIMS) { const m = RIMS[d], n = m.userData.n; m.count = n; m.visible = n > 0; if (n) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } }
  caliperMesh.count = nCal; caliperMesh.visible = nCal > 0;
  if (nCal) { caliperMesh.instanceMatrix.needsUpdate = true; caliperMesh.instanceColor.needsUpdate = true; }
  plateMesh.count = nPlate; plateMesh.visible = nPlate > 0;
  if (nPlate) { plateMesh.instanceMatrix.needsUpdate = true; plateCell.needsUpdate = true; }
  MAT.plate.emissiveIntensity = 0.06 + 0.32 * ns;
  poolMesh.count = nPool; poolMesh.visible = nPool > 0;
  if (nPool) { poolMesh.instanceMatrix.needsUpdate = true; poolMesh.instanceColor.needsUpdate = true; }
  if (dentMesh) {
    dentMesh.count = nDent; dentMesh.visible = nDent > 0; if (nDent) dentMesh.instanceMatrix.needsUpdate = true;
    crackMesh.count = nCrack; crackMesh.visible = nCrack > 0; if (nCrack) crackMesh.instanceMatrix.needsUpdate = true;
    crackMesh.material.emissiveIntensity = 0.06 + 0.22 * ns;
  }
  glow.flush();
  if (dt > 0) { smoke.step(dt); fire.step(dt); }
  smoke.flush(); fire.flush(); skid.flush();
}

/** Nitro tank: burns while the player holds `boost` (and is not braking), refills after a short pause, slowly from empty. */
function nitroStep(v, dt) {
  if (!(v.nitro >= 0)) v.nitro = 1;
  if (dt <= 0) return;
  const tu = v.tune || ZERO_TUNE, lN = clamp(tu.nitro || 0, 0, 2);
  const I = G.input, pl = G.player;
  const seated = !pl || (pl.inVehicle === v && (!pl.state || pl.state === 'drive'));   // not while still climbing in
  const want = v.driver === 'player' && seated && !G.modal && G.mode === 'play' && !v.dead && !v.kinematic && !v.parked &&
    !!(I && I.act && I.act('boost')) && (v.controls.throttle || 0) > -0.05;
  let on = want && v.nitro > (v.boosting ? 0 : 0.08);
  if (on) {
    v.nitro = Math.max(0, v.nitro - dt / (TUNE.burn * (1 + 0.5 * lN))); v._nitroIdle = 0;
    if (v.nitro <= 0) on = false;
  } else {
    v._nitroIdle += dt;
    if (v._nitroIdle > TUNE.delay) v.nitro = Math.min(1, v.nitro + dt / TUNE.refill * (0.5 + 0.7 * Math.min(1, v.nitro / 0.3)));
  }
  if (on !== v.boosting) {
    v.boosting = on;
    if (on) { v._pitchV -= 0.35; if (v._u > 2) v._u += 1.2; v._boostT = 0; }
    if (v.driver === 'player' || !on) G.emit('boost', { on, vehicle: v });
  }
  if (on) v._boostT += dt;
}
/** Physics for every non-kinematic vehicle + visuals (wheels, lights, effects) for all. */
export function update(dt) {
  if (!ready) return;
  const V = G.vehicles;
  const pv = G.player && G.player.inVehicle;
  const modal = !!G.modal;
  // headlight toggle for the player's car (L)
  if (pv && !modal && G.input && G.mode === 'play' && G.input.actHit && G.input.actHit('lights')) pv.lightsOn = !pv.lightsOn;
  // a venue screen / mini-game owns the keyboard: the player's vehicle coasts and brakes gently
  if (pv && modal && pv.driver === 'player' && pv.controls) {
    const c = pv.controls; c.throttle = pv.speed > 0.5 ? -0.3 : 0; c.steer = 0; c.horn = false; c.handbrake = Math.abs(pv.speed) < 1.5;
  }
  let maxMove = 0;
  for (let i = 0; i < V.length; i++) {
    const v = V[i]; if (v.removed) continue;
    nitroStep(v, dt);
    if (v.kinematic) kinematicDerive(v, dt);
    else if (v.parked) { v.speed = 0; v._u = 0; v._vl = 0; v._r = 0; v.vel.set(0, 0, 0); v.braking = false; v.slip = 0; v._spin = 0; v.rpm = damp(v.rpm, 0, 4, dt); v.gear = 0; }
    else { const mv = Math.hypot(v._u, v._vl) * dt; if (mv > maxMove) maxMove = mv; }
    if (v.alarm && (G.time > v._alarmEnd || v.driver || v.kinematic)) stopAlarm(v);
    const hn = !!v.controls.horn;
    if (hn && !v._hornPrev) G.emit('horn', { x: v.pos.x, z: v.pos.z, vehicle: v });
    v._hornPrev = hn;
  }
  // fast movers: split the frame so car-to-car contacts are found before one car passes through another
  const K = dt > 0 ? Math.min(4, Math.max(1, Math.ceil(maxMove / 0.7))) : 1;
  for (let k = 0; k < K; k++) {
    for (let i = 0; i < V.length; i++) { const v = V[i]; if (!v.removed && !v.kinematic && !v.parked) physics(v, dt / K); }
    if (dt > 0) collidePairs();
  }
  // speed / nitro amounts for the camera, blur, wind and HUD
  if (!G.fx) G.fx = { speed: 0, boost: 0 };
  if (dt > 0) {
    const tS = pv ? clamp(Math.abs(pv.speed) / 70, 0, 1) : 0, tB = pv && pv.boosting ? 1 : 0;
    G.fx.speed = damp(G.fx.speed || 0, tS, 4, dt);
    G.fx.boost = damp(G.fx.boost || 0, tB, tB > G.fx.boost ? 9 : 3, dt);
    if (G.fx.boost < 0.002) G.fx.boost = 0; if (G.fx.speed < 0.002) G.fx.speed = 0;
  }
  visuals(dt);
  for (let i = 0; i < V.length; i++) {
    const v = V[i];
    v._px = v.pos.x; v._pz = v.pos.z; v._pyaw = v.yaw; v._pspeed = v.speed; v._kinPrev = v.kinematic;
  }
}
