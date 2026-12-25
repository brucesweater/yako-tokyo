# ARCH3 — round 3 contract (2026-12-07 afternoon)

Bruce: "make the jump bigger and add some weapon in it can attack someone else, also add more build in the game that can go in.
And add that NPC could die. Also add a tokyo tower in the game." — fast, as parallel as possible, without losing quality.

Read docs/ARCH.md and docs/ARCH2.md first; everything there still holds unless this file changes it. docs/V2-REPORTS.md has
every earlier agent's final report (exact exports, fields, events, positions).

**Changed rule:** ARCH.md said "no firearms / no weapons". Round 3 adds melee and thrown weapons at the owner's request.
Still no firearms. Still original work: no real brands, nothing copied from an existing game (no borrowed catchphrases,
HUD layouts, icons or sounds). The one real name now allowed is the landmark itself: Tokyo Tower / 東京タワー.

**Tone.** Violence is stylised: no blood, no gore. A hit is an impact flash, dust and a sound; a dead NPC falls, lies still and
fades out after ~25 s. Children (archetype 'kid') can never be hurt: they run. Hurting bystanders is never rewarded (no money
from them, no challenge counts them); it raises police heat fast.

**Save early.** Usage may be cut at any moment and another agent may have to continue from your file. Write working
increments to your file every few minutes; every save must leave the file valid and the game bootable; keep a short
`PROGRESS NOTES (round 3)` comment near the top of your file: done / in progress / not started.

## Who owns what (stage A — all at once)

| agent | files | job |
|---|---|---|
| combat | src/game/combat.js (new) | weapons, inventory, attack timing, hit resolution, projectiles, targets |
| player3 | src/entities/player.js | bigger jump; attack animation from G.combat; hand anchor; landing on things |
| peds3 | src/entities/peds.js | NPC health, knock-out, death, fleeing, fighting back, witnesses, statics reacting |
| police3 | src/game/police.js | heat from 'crime' events, response to violence and to an armed player |
| shells3 | src/world/buildings.js, src/world/rooms.js | ten more walk-in rooms (shells, fronts, doors); custom-room support |
| tower | src/world/tower.js (new), src/world/landmarks.js | Tokyo Tower: exterior, base, three room shells, lifts, plaza |
| venues3 | src/game/venues.js | the new spot kinds (shops, mini-games) |
| hud3 | src/game/hud.js, src/core/input.js, src/core/touch.js | weapon HUD, hit feedback, map icons, touch buttons |
| audio3 | src/game/audio.js | weapon, hit, KO sounds; new room tones; tower |
| game3 | src/game/missions.js, src/game/activities.js | tips for the new things, new challenges, lucky cats out of the tower block |
| env3 | src/render/env.js, src/world/props.js, src/world/ground.js | frame cost indoors, tower in the passes, plaza kerbs and street furniture |
| cars3 | src/entities/vehicles.js, src/entities/traffic.js | weapons vs vehicles, drivers reacting, no parking on new doors / plaza |

Stage B (when shells3 and tower are done): rooms-c → src/world/interiors_c.js (dojo, gym, sento, hotel, pharmacy);
rooms-d → src/world/interiors_d.js (sushi, karaoke, books, catcafe, electronics); rooms-t → src/world/interiors_t.js
(tower lobby, main deck, top deck). Then reviewers.

Lead plumbing already in (do not edit): layout.js (block (0,3) is kind 'T'; `POI.tower`; `TOWER_SITE = {block, x0, x1,
z0, z1, cx, cz}` = lot x −242.3…−176.45, z 12.2…72.3), g.js (`G.combat`), input.js action `weapon` (Q / pad LT), main.js
(new modules wired: init order env, ground, buildings, rooms, landmarks, tower, props, signs, vehicles, peds, combat,
interiors_a…d, interiors_t, traffic, player, police, missions, activities, venues, photo, audio, hud; play update order:
world…, player, combat, traffic, peds, police, vehicles, missions, activities, venues, photo).

## Combat

`G.combat` (written ONLY by combat.js): `{ owner: 'combat' (set in combat.init — while it is null player.js keeps its old
punch), weapon: id, phase: 'idle' | 'windup' | 'strike' | 'recover', t: 0..1 within the phase, style: 'punch' | 'swing' |
'slash' | 'throw', armed: weapon !== 'fists', combo: n }`.

Weapons (`combat.WEAPONS`, ids fixed; numbers are a starting point — tune by play):

| id | name | price | style | damage | reach | notes |
|---|---|---|---|---|---|---|
| fists | Fists 素手 | — | punch | 12 | 1.1 m | always owned; 3-hit combo |
| bat | Bat バット | ¥4,000 | swing | 34 | 1.7 m, 100° arc | knock-back; dents vehicles |
| bokken | Bokken 木刀 | ¥9,000 | swing | 28 | 1.9 m | fast, 3-hit combo |
| katana | Katana 刀 | ¥60,000 | slash | 70 | 2.0 m | lethal |
| shuriken | Shuriken 手裏剣 | ¥3,000 / 10 | throw | 30 | 28 m | ammo; auto-aim at the nearest target within a 14° cone |

Ped health 100 (tough archetypes 140, elders 60). Non-lethal weapons (fists, bat, bokken) knock out at 0 hp (gets up after
8–15 s) unless the hit is far over (≥ 40 past zero) → dead; lethal ones kill at 0.

combat.js exports: `WEAPONS`, `getWeapon()`, `owns(id)`, `give(id, ammo = 0)`, `ammo(id)`, `select(id)`, `cycle(dir = 1)`,
`isArmed()`, `attack()` (what the attack key does), `addTarget({x, z, y, r, h, onHit(dmg, info)})` → handle (training
dummies, breakables), `removeTarget(h)`, `getState()` (= G.combat). Inventory in `G.store` key `'combat'`, reset on
'newgame'. It reads `input.actHit('punch')` (attack) and `actHit('weapon')` (next weapon) itself — only on foot, not in a
vehicle, not while `G.modal`, not in photo mode. It builds the weapon meshes and parents the held one to
`player.handAnchor?.()`; thrown shuriken are one InstancedMesh. Hit resolution each strike: peds (`peds.pedsNear` →
`peds.damagePed`, falling back to the old `peds.hitPed` while the new API is missing), static people
(`peds.staticsNear` / `damageStatic`), vehicles (the existing vehicles damage API + an impulse), police units
(`police.getUnits()`), its own targets. Emits `'attack' {weapon, style, x, z, yaw}` at strike start and
`'hit' {weapon, target: 'ped' | 'static' | 'vehicle' | 'police' | 'dummy', x, y, z, dmg, lethal}` per hit.

player.js (player3): exports `handAnchor()` → Object3D fixed in the right hand (document its axes in a comment: combat.js
lays weapons along it), animates arms and torso from `G.combat` (punch, swing, slash, throw; weapon held at rest when
armed; no weapon drawn while riding or driving), and stops reading the punch key and resolving hits itself once
`G.combat.owner === 'combat'`. `damage(amount, source)` stays. Jump: see below.

peds.js (peds3): `G.peds` entries gain `hp, hpMax, dead, down, hostile`. Exports `pedsNear(x, z, r, out)` → alive peds
within r (reused array), `damagePed(ped, dmg, info {by: 'player' | 'vehicle' | 'ped', weapon, lethal, dx, dz})` →
`{dead, down, hp}`, `staticsNear(x, z, r, y, out)`, `damageStatic(handle, dmg, info)`, `isHostile(ped)`. Events
`'pedhit' {ped, x, z, dmg, by, weapon}`, `'peddown' {ped, x, z, by}`, `'peddead' {ped, x, z, by, weapon}` and — because
peds.js knows who is looking — `'crime' {kind: 'assault' | 'weapon' | 'kill' | 'body', x, z, seen (witnesses within sight),
room (room id or null)}`. Bystanders flee (some crouch, some phone it in → `seen`), the 'street' and 'host' archetypes may
fight back (walk up, punch → `player.damage(8, 'ped')`), knocked-out people get up, bodies fade after ~25 s and the slot is
recycled. Cars at speed can now kill (existing `hitPed` API stays; add the lethal rule inside). Static people duck and stay
down while a fight is in their room (they are never killed; their shop refuses service for two minutes — venues.js reads
`'crime'` with `room`).

police.js (police3): listens to `'crime'`: unseen crimes add nothing; seen assault with fists +0.5 (never above heat 2 from
fists alone), with a weapon +1, kill +2 (at least heat 3 after the second), hitting a police vehicle +2; a body found later
+0.5. An armed player within sight of a unit raises heat to at least 1. Units already bust on foot as before.

## Jump (player3)

Now 0.45 m. Target: tap ≈ 1.3 m, held ≈ 2.2 m (variable height), running long jump ≥ 6 m, a little air control, short
coyote time and jump buffering, a landing crouch, fall damage only above ~9 m. He can land ON things: vehicle roofs and
bonnets, vending machines, kiosks, low walls, the showroom turntables (use collider heights from layout — read how
`isBlocked(x, z, r, minH)` and collider tops work before choosing), and vault a guard rail at a run. Never through walls or
room glass, never onto the outside of an upper room, never out of the map. `G.player.airborne` (bool) for other modules.

## Rooms added in round 3

Ten street rooms by shells3 (kinds fixed, one room each, spread over all five districts, each on a street front the player
passes; not within 12 m of an existing room door, a POI, an activity start point or a parking-lot mouth):
`dojo` (martial-arts supply shop with a small training floor), `gym` (boxing gym), `sento` (public bath — entrance hall +
bath hall, one room), `hotel` (capsule hotel), `pharmacy` (drugstore), `sushi` (conveyor-belt sushi), `karaoke`,
`books` (bookshop / manga), `catcafe`, `electronics`. rooms.js gains FINISH and LIGHT entries and a front style per kind.

**Custom rooms.** tower.js registers three rooms itself with `layout.addRoom` and `room.data.custom = true`, `room.shell =
null`. rooms.js must NOT build a shell, front or door for a custom room and must not crash on it anywhere, but must still
serve `group(room)`, culling, `LIGHT[kind]` (with a fallback for unknown kinds) and `doorOpen(room)` → 1. Every module
that walks `layout.ROOMS` must tolerate `room.shell === null`, `room.door === null` and unknown kinds.

Spots (venues3 runs them; furnishing agents register them; fields as in ARCH2 — kind, x, z, y, yaw, r, label, jp, room,
data):

| kind | where | what happens |
|---|---|---|
| armory | dojo | shop list of `combat.WEAPONS` (buy, buy ammo) → `combat.give` |
| gym-bag | gym | timing mini-game on the heavy bag; three wins = +10 % punch damage (permanent, saved; cap +30 %) |
| bath | sento | ¥500 soak: full health, 'Refreshed' buff, clock +30 min |
| capsule | hotel | ¥3,000 sleep until morning (as `bed`) |
| pharmacy | pharmacy | shop list: medkit (carry 3; used automatically below 25 % health), energy drink (run buff) |
| sushi-seat | sushi | plates ¥200–¥600 off the belt: heal + 'Well fed' |
| karaoke | karaoke | rhythm mini-game (keys in time with an original tune from audio.js or its own beeps), score → small prize |
| bookshelf | books | shop list: city guide (lucky cats on the map), drift manual (drift zones tip), car magazine (a tuning discount) |
| cat | catcafe | pet a cat: 'Calm' buff (heat cools faster for 5 min) |
| cafe-seat | catcafe | order a drink (as `bar-seat`) |
| gadgets | electronics | shop list: police scanner (units on the minimap), nitro canister (refill once), dash cam (photo mode in cars) |
| souvenir | tower main deck | shop list: small collectibles shown on the flat's shelf |
| lift, scope | tower | as ARCH2 (lift `data.price` on the way up: ¥1,200 lobby → main deck, ¥800 main → top deck) |

Training dummies (dojo, gym) are `combat.addTarget` objects placed by the furnishing agent, not spots.

## Tokyo Tower (tower.js)

On `layout.TOWER_SITE` (66 × 60 m lot; Chuo Avenue z = 0 to the north, the park across Suzu Lane to the east, the shrine
across the avenue). True to the real silhouette at full height: 333 m, four splayed lattice legs curving in to a slim
shaft, international-orange and white bands, the two-storey main deck at 150 m, the small top deck at 250 m, the antenna
mast; a low base building under the legs. At night the whole structure is floodlit warm orange with white deck windows,
red aircraft beacons and a top light; by day orange and white paint. Lattice from merged thin members (X-bracing panels),
not textures on flat planes: it is seen from 5 m and from 500 m. ≤ ~120k triangles, ≤ 8 draw calls, a cheap far version
past ~250 m if needed. Collision: the four leg bases, the base building walls (lobby carved with `carveBox`), plaza free.
Rooms it registers (custom): `towerlobby` (ground floor of the base building, wide open entrance on the north side toward
Chuo Avenue — no door leaf), `towerdeck` (upper, y = 150, a square ring around the lift core, glass all round, a few
look-down glass floor panels), `towertop` (upper, y = 250, small, glass all round). Lift spots: lobby ↔ main deck, main
deck ↔ top deck. Export `TOWER = {x, z, h, lobby, deck, top}`. The far-skyline "Akari Spire" in landmarks.js goes (two
lattice towers would read as a mistake). A paved plaza with the tower's name set in the paving is part of tower.js (laid
just above the lot surface like the park does).

## Budget and testing

ARCH2 budget plus this round: ≤ ~560 draw calls on high at the worst spot; rooms as before (≤ ~12 calls, ≤ ~60k tris each).
Smoke runs as before (`./smoke.sh <tag> '<js>'`, `REALTIME=1`, `VIEW=… TOUCH=1`); `node tools/ablate.mjs` (after `MIN=0
./build.sh dist/smoke-prof`) prints real frame cost per part of the scene. Many agents share the GPU: judge cost by calls
and triangles, not by frame time.

## Small shared fields (set by one module, read by others — all optional-chained, all reset on 'newgame')

- `G.player.punchK` (1…1.3, venues.js from the gym) → combat.js multiplies fist damage.
- `G.player.calmUntil` (G.time value, venues.js from the cat café) → police.js cools heat 1.6× faster while G.time is below it.
- `G.player.scanner` (bool, venues.js from the electronics shop) → hud.js shows police units on the minimap.
- `G.player.radar` (bool, electronics shop) → hud.js shows the speed cameras on the map.
- `G.player.medkits` (0…3, venues.js; it also applies them below 25 % health) → hud.js shows the count.
- `G.player.airborne` (bool, player.js).
- vehicles.js: `spec.roofH` and `spec.bonnetH` (heights above the ground a person can stand on) and
  `hitVehicle(v, dmg, info {weapon, x, z, dx, dz})` (dent, damage, alarm on a parked car; the AI driver reacts).
- tower.js: `TOWER`; buildings.js: `roomPlan()` lists every street room it made.
