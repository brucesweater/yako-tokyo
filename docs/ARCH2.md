# YAKŌ v2 — additions to the build contract

Read `docs/ARCH.md` first: everything there still holds (look, originality, conventions, events, rendering rules, testing).
This file adds what version 2 needs. The owner played v1 and asked for: **more ways to play, more speed, buildings you can
walk into, and better quality everywhere (city, cars, people, sound).**

## What v2 adds (who builds what)

| file | job | when |
|---|---|---|
| `src/world/buildings.js` + `src/world/rooms.js` | hollow chosen buildings into **rooms** (opening in the facade, real glass front, doorway, collision), the room shell kit, sliding doors, the one interior light | stage 1 |
| `src/entities/vehicles.js` | faster cars, nitro, tuning multipliers, new types (hatch, suv, bike, scooter, pbike), `G.fx` | stage 1 |
| `src/core/input.js` | gamepad, touch controls (own on-screen overlay), the new actions | stage 1 |
| `src/game/activities.js` | time trials with ghosts, drift zones, speed traps, hot pursuit, challenges, quick-start modes | stage 1 |
| `src/game/hud.js` | GPS route, better minimap / full map, nitro gauge, title-screen mode menu, modal rule | stage 1 |
| `src/render/env.js` + `src/render/photo.js` | no rain inside rooms, speed effect, frame cost, photo mode | stage 1 |
| `src/world/landmarks.js` | expressway viaduct, far bank, the view from above | stage 1 |
| `src/world/ground.js` + `src/world/props.js` | road and pavement detail, street furniture, clear doorways | stage 1 |
| `src/entities/peds.js` | static people (clerks, customers), better people | stage 1 |
| `src/game/police.js` | pursuit at the new speeds, police bikes, helicopter | stage 1 |
| `src/world/interiors_a.js`, `interiors_b.js` | furnish the rooms, register spots | stage 2 |
| `src/game/venues.js` | what you DO at spots: shop, eat, sleep, outfits, mini-games, dealer, tuning | stage 2 |
| `src/entities/player.js` | on-foot speed, room camera, upper rooms, bike rider, outfits | stage 2 |
| `src/entities/traffic.js`, `src/game/missions.js`, `src/game/audio.js`, second pass on vehicles / buildings | stage 2 |

`src/main.js`, `src/core/g.js`, `src/core/util.js`, `src/world/layout.js` belong to the lead: **do not edit them** (input.js is
the input agent's this round). New modules are already wired into main.js as stubs.

Module order — init: env, ground, buildings, rooms, landmarks, props, signs, vehicles, peds, interiors_a, interiors_b, traffic,
player, police, missions, activities, venues, photo, audio, hud. Update in play: env, ground, buildings, rooms, interiors_a,
interiors_b, landmarks, props, signs, player, traffic, peds, police, vehicles, missions, activities, venues, photo, then
`player.updateCamera`, then `G.cameraOverride`, audio, hud, render. On the title screen: the world modules (incl. rooms and
interiors) + traffic, peds, vehicles.

**Calling another module's NEW function:** it may not exist yet while you work (its agent runs at the same time). Import the
module as a namespace and call with optional chaining — `import * as player from '../entities/player.js'; player.setOutfit?.(o)`
— and behave sensibly when it is missing. Never crash because a v2 feature of another module is absent.

## Shared state added to `G` (src/core/g.js)

- `G.fx = { speed, boost }` — vehicles.js writes them every frame for the vehicle the player drives (0 when on foot):
  `speed` 0..1 (|speed| / 70 m/s, clamped), `boost` 0..1 while nitro burns. env.js (speed blur), player.js (camera), audio.js
  (wind, nitro) and hud.js read them.
- `G.modal` — `null`, or a string id while a venue screen, mini-game, challenge list or photo mode owns the keyboard.
  The owner sets it and clears it. While it is set: player.js takes no movement / punch / enter input, vehicles ignore player
  input, **hud.js must not open the pause menu or the map** and hides its key hints; the modal owner closes on Esc / `back`.
- `G.cameraOverride` — `null` or `function(rawDt)`; main.js calls it after `player.updateCamera` so it can place `G.camera`
  (photo mode, mini-game view, rides). Clear it when done.
- `G.blipSources` — array of functions returning an array of `{x, z, type, label, glyph?, color?}` (reuse one array, no
  per-frame garbage). hud.js draws them on the minimap and full map next to `missions.getBlips()`. Types hud.js knows in v2:
  `shop food arcade clothes home dealer bar tower trial drift trap pursuit job target`; unknown types draw as a plain dot.
- `G.sandbox` — true when the game was started as FREE ROAM from the title screen.
- `G.store.get(key, default)` / `G.store.set(key, value)` — persistence (JSON). The artifact frame blocks localStorage, so it
  silently falls back to memory: never touch `localStorage` yourself.
- `G.input.touch` — true once on-screen touch controls are showing.

## New input actions (`G.input.act / actHit`)

`boost` (Shift or N while driving; pad RB) · `photo` (V) · `challenges` (K) · `back` (Q / Backspace; pad B) — plus the
existing `accept` (E / Enter; pad A) which is also **"use"** at a spot. Raw keys are available as `G.input.key(code)` /
`G.input.hit(code)` (mini-games may read arrows / WASD / Space this way while they hold `G.modal`).

## Rooms (src/world/layout.js: `ROOMS`, `addRoom`, `roomAt`, `roomById`, `carveBox`)

A **room** is a real space inside a building that the player walks into from the pavement through a doorway — no loading
screen, seen through real glass from the street. buildings.js creates each one in `init()`:

1. picks the building and ground-floor unit, removes the painted fake shop front there, builds real glazing with a doorway,
2. hollows the collision: `carveBox(room rectangle)` + `carveBox(doorway slot through the front wall)`,
3. registers it: `addRoom({ kind, name, jp, x0, z0, x1, z1, y, h, side, door: {x, z, nx, nz, w}, block })`,
4. builds the shell (floor, inner walls, ceiling) and the sliding door with the kit in `rooms.js`.

Room fields: `id` (`kind-1`, `kind-2`, …), `kind`, `name`, `jp`, inner floor rectangle `x0 z0 x1 z1`, `cx cz`, floor height
`y` (= `CURB` 0.15 at street level, flush with the pavement), clear height `h`, `side` (wall with the street door), `door`
(centre of the doorway on the facade line, outward unit normal, clear width), `upper` (true when `y > 1`), `solids`
(upper rooms only: `[{x0,z0,x1,z1}]` obstacles), `data` (free for the furnishing module).

**The rooms of v2** (kinds are fixed — other modules look rooms up by kind):

| kind | what | where | inner size (about) |
|---|---|---|---|
| `konbini` ×2 | 24 h convenience store | one on the shop row across Minami Street from the starter parking (around x 15…45, z ≈ 75), one in Shiomi or Suzunomori | 9 × 7 m |
| `arcade` | game centre | same shop row as the first konbini, or Beni-kōji | 10 × 9 m |
| `ramen` | ramen counter | Beni-kōji, near Lantern Lane | 4.5 × 8 m |
| `clothing` | boutique | core, near the scramble | 7 × 8 m |
| `bar` | small bar | Beni Alley | 5 × 9 m |
| `apartment` | the player's flat (safehouse) | the building next to the starter parking, block (3,4) | 6 × 8 m |
| `dealer` | car showroom + tuning desk | on Shiomi Avenue or Akari Avenue, wide glass front | 14 × 10 m |
| `lobby` | lobby of the tallest tower at the scramble, with a lift | core | 8 × 8 m |
| `skydeck` | observation deck at the top of the same tower (upper room, reached by the lift) | above the lobby | 16 × 16 m ring, glass all round |

Rules for everything inside a room:
- Floors at street level sit at `y = CURB` so there is no step at the door. Doorway clear width ≥ 1.5 m, clear height 2.1 m.
- Interior meshes: `castShadow = false`, `receiveShadow = false`, `userData.noMirror = true`, default layer. Merge / instance:
  a furnished room should cost ≤ ~12 draw calls and ≤ ~60k triangles. Hide a room's groups when the camera is > 70 m away.
- Lighting: **one** real `PointLight` for all rooms (owned by rooms.js, moved to the room nearest the camera, no shadows).
  So every interior material must also look lit on its own: use the kit's lit materials (emissive ≈ colour × 0.3–0.5 at
  night, scaled so a room reads as a bright shop from across the street without bloom-burning — konbini brightest, bar dimmest).
- Solid furniture registers collision with `addBox` / `addCircle` in the normal grid (street-level rooms). Leave a clear
  walking path ≥ 1.1 m wide from the door to every spot.
- Glass you can see through both ways (transparent, `depthWrite: false`, drawn after the interior).
- No rain inside: env.js masks rain inside room boxes. Rooms need a ceiling.

## Spots (src/world/layout.js: `SPOTS`, `addSpot`, `removeSpot`, `spotNear`)

A **spot** is something the player uses: walk within `r` metres, a prompt appears, press E. Furnishing modules (and anyone
else) register spots; **venues.js** shows the prompt and runs what happens. Spot: `{id, kind, room, x, z, y, yaw, r, label,
jp, data}`. Spot kinds of v2 (venues.js implements each; unknown kinds are ignored):

| kind | where | what it does |
|---|---|---|
| `counter` | konbini | shop menu: food and drinks (heal, short buffs), umbrella, lucky scratch card |
| `ramen-seat` | ramen | eat: sit, short beat, full health + "well fed" buff |
| `crane` | arcade | claw-crane mini-game (¥100 a try), prizes = collectible plushies |
| `cabinet` | arcade | retro arcade mini-game on a cabinet screen (original 2D game), high score |
| `rack` | clothing | outfit menu: buy and wear jackets / looks |
| `wardrobe` | apartment | wear outfits you own |
| `bed` | apartment | sleep: choose the hour to wake, heals, saves |
| `bar-seat` | bar | drink (small buff), talk to the bartender (rumours = hints) |
| `darts` | bar | darts mini-game |
| `dealer-desk` | dealer | buy cars (delivered to the kerb outside), list of what you own |
| `tuner-desk` | dealer | tune the car you came in: engine, tyres, nitro, armour, respray |
| `lift` | lobby ⇄ skydeck | `data.to` = room id: fade, move the player to the other room |
| `scope` | skydeck | coin telescope: zoomed view you can pan |
| `omikuji` | shrine (outdoor) | draw a fortune for ¥100: a small random buff |
| `gacha` | arcade / street | capsule toy, collectible |

## Player API added in stage 2 (player.js) — call with `?.`

`player.teleport(x, z, yaw, y)` (4th argument: floor height, puts the player in the room at that height) ·
`player.setOutfit(o)` / `player.getOutfit()` (`o = {jacket: 0xRRGGBB, trim, pants, shoes, cap: bool, id}`) ·
`G.player.room` (the room the player stands in, or null) · event `room` `{room, prev}` when it changes.

## Vehicles added in stage 1 (vehicles.js)

- New types in `VEHICLE_TYPES` / `VEHICLE_SPECS`: `hatch` (hot hatch — the new starter car), `suv`, `bike` (sport motorbike),
  `scooter`, `pbike` (police motorbike). Bikes have `spec.bike = true` and `spec.rider = {y, z}` (seat position in the
  vehicle frame). A bike leans: `v.lean` (radians, + = leaning left). The model shows its own built-in rider only for AI
  riders; when the player rides, player.js poses the hero on the seat.
- Nitro: `v.nitro` 0..1 (tank), burns while the player holds `boost`, refills slowly; event `boost` `{on}`.
- Tuning: `v.tune = {engine: 0..3, tyres: 0..2, nitro: 0..2, armor: 0..2}` (all 0 by default). Physics reads it every
  frame: engine +12 % acceleration and +7 % top speed per level, tyres +5 % grip per level, nitro +50 % tank per level,
  armor −20 % damage per level. venues.js writes it.
- `v.owned = true` marks a car the player bought; `v.missionCar = true` a car a job needs. **Nothing may despawn those.**

## New events

| event | data | emitted by |
|---|---|---|
| `door` | `{room, open}` | rooms.js |
| `room` | `{room, prev}` | player.js |
| `venue` | `{type: 'open'|'close'|'buy'|'eat'|'sleep'|'outfit'|'win'|'deny'|'tune', spot, item, cost}` | venues.js |
| `activity` | `{id, kind: 'trial'|'drift'|'trap'|'pursuit', state: 'start'|'checkpoint'|'finish'|'fail'|'record', time, best, medal, score}` | activities.js |
| `challenge` | `{id, title, reward}` | activities.js |
| `boost` | `{on}` | vehicles.js |
| `quickstart` | `{mode: 'story'|'free'|'trial'|'drift'|'pursuit'}` | hud.js (title menu), right after `G.startGame()` |
| `menu` | `{open: 'challenges'|'photo'}` | hud.js (pause menu buttons) |
| `newgame` | – | missions.js (`resetSave`) — every module resets its own progress |
| `ui` | `{type: 'move'|'select'|'buy'|'deny'|'win'|'open'|'close'}` | any menu, for audio.js |

## Economy (keep prices and pay in proportion)

Start ¥800. Story mission ¥15,000–40,000 · side-job run ¥4,000–10,000 · time-trial gold ¥12,000 · challenge ¥2,000–20,000 ·
snack ¥150–400 · ramen ¥900 · crane try ¥100 · outfit ¥6,000–30,000 · tune step ¥25,000–90,000 · cars ¥60,000 (kei) …
¥220,000 (hatch) … ¥600,000 (sport) … ¥2,400,000 (supercar) · bikes ¥90,000–350,000. Always `G.addMoney(±n, reason)`;
show ¥ with thousands separators.

## Budget for v2

More is on screen, so the frame budget on high is now ≤ ~520 draw calls. Everything new must be merged / instanced, culled
by distance, and cost nothing when far away or not in use. No per-frame allocations. `?q=low` must stay light: on low,
skip decorative extras.

## Testing reminders

- `./smoke.sh <tag> '<js>'` (headless Chrome with WebGL; `T.step(n, dt)` fast-forwards). `REALTIME=1 ./smoke.sh …` runs the
  real 60 fps loop: wait with `await new Promise(r => setTimeout(r, ms))` and press keys with
  `window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW', key: 'w', bubbles: true}))` + the matching `keyup`.
- `T.mods.<module>` reaches every module; `T.layout` the map; `T.mods.player.teleport(x, z, yaw)`,
  `T.mods.player.putInVehicle(v)`, `T.mods.vehicles.createVehicle(type, x, z, yaw)` move things for a test.
- The player now starts on the pavement at (34.6, 85.9), 7 m from the starter car at (30.9, 92.3).
- `node tools/sandbox-check.mjs` plays the release build inside a sandboxed frame (no storage, no pointer lock) — the way the
  owner sees it.

## Additions after stage 1 (these exist now)

- More shared state: `G.player.runBoost = {k, until}` — venues.js sets it (energy drink …); player.js multiplies run speed by
  `k` while `G.time < until`. `G.env.indoor` — the room the camera is in, or null (env.js).
- More events: `photo` `{}` (photo.js, a picture was taken) · `heli` `{on, x, z}` (police.js) · `waypoint` `{x, z}` | null (hud.js).
- **input.js / touch.js** — touch controls and gamepad are in. `G.input.touch`, `body.touch`, overlay `#yk-touch` (shown only in
  play). `G.input.locked()` is now also true while touch controls show or a gamepad was used in the last 3 s (camera-relative
  movement). `G.input.rumble(ms, strong, weak)`. Touch buttons hold real key codes, so `act()` / `key()` just work. While
  `G.modal` is set the D-pad / stick act as arrow keys and a BACK button shows.
- **hud.js** — `setWaypoint(x, z)`, `clearWaypoint()`, `getWaypoint()`, `getRoute()` → `{pts, dist, label, col}`, `setMap(open)`.
  The GPS line goes to: the waypoint, else a `G.blipSources` blip of type `'target'`, else the mission blips. The title has
  the five-mode menu and emits `quickstart`; the pause menu emits `menu`. hud.js sets `G.sandbox` for FREE ROAM. The HUD
  hides itself while `body.photo`, and hides hints / refuses pause + map while `G.modal`.
- **env.js / photo.js** — rain is masked inside the 4 rooms nearest the camera. Speed blur follows `G.fx`. Small meshes drop
  out of the mirror and shadow passes by distance (`userData.keepShadow = true` keeps a shadow; `userData.noMirror = true`
  skips the mirror). `photo.enter()`, `photo.exit()`, `photo.snap()`, `photo.isActive()`. In photo mode the keys W A S D R E F C
  1–5 T L O Space are used by the camera: **every module must ignore its own hotkeys while `G.modal` is set.**
- **props.js** — `KEEP_CLEAR`, `keepBlocked(x, z, rad)` (door and start-walk clear zones), `FURNITURE` (`{kind, x, z}`).
- **landmarks.js** — `XWAY` (the expressway over the canal: scenery only).
