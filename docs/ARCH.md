# YAKŌ 夜行 — Tokyo After Dark · build contract

An original open-world driving/crime game set in a compact fictional Tokyo ward at night, in the browser (three.js r170, one self-contained HTML file). On foot and in cars: walk the scramble crossing, take cars, drive through traffic, get chased by police, run jobs. **Small map, very high quality.**

## The look (most important)
Photographic night Tokyo just after rain: long-exposure street photography. Deep blue-black shadows, white LED and warm sodium street light, saturated magenta / cyan / red / green signage that blooms softly, wet asphalt that mirrors the signs, haze in the distance, dense visual clutter (signs, wires, poles, vending machines, rails). Real proportions: lane 3.25 m, storey 3.2–3.6 m, person 1.7 m, car 4.4 × 1.7 × 1.45 m, sidewalk 3.2 m, kerb 0.15 m. Detail beats size: prefer many small believable things over big empty surfaces. No flat untextured boxes anywhere the player can get close to.

**Original work only.** Do not copy any existing game's name, UI look, HUD, fonts, radio stations, characters or missions. No real brands or real place names: invent shop names, in Japanese (kanji/kana) with small English where a real sign would have it. Tone: stylish, a little dry humour, no gore, no firearms (fists and cars only).

## Ownership
You own exactly the file(s) named in your task. **Never edit** `src/main.js`, `src/core/*`, `src/world/layout.js`, the build tools, or another module's file. If you need something from one of them, work around it inside your file and say so in your final report. Your file currently holds a STUB: keep every exported name and signature it has (others import them), replace the body, add exports if useful.

| file | job |
|---|---|
| `src/core/g.js` `input.js` `util.js` | shared context `G`, input actions, helpers (lead) |
| `src/world/layout.js` | THE MAP: roads, blocks, lane graph, signals, POIs, static collision (lead). **Read it fully.** |
| `src/render/env.js` | renderer look, sky, day/night, rain, wet mirror, post-processing, `render()` |
| `src/world/ground.js` | roads, markings, crosswalks, sidewalks, kerbs, parking lots, canal water |
| `src/world/buildings.js` | all buildings on blocks; exports `FACADES` |
| `src/world/signs.js` | neon, vertical signs, billboards, LED screens, awnings, lanterns |
| `src/world/props.js` | street lamps, traffic lights, poles + wires, vending machines, rails, trees … |
| `src/world/landmarks.js` | railway + station + trains, shrine, park, koban, perimeter, far skyline |
| `src/entities/vehicles.js` | vehicle models + driving physics (see the Vehicle contract in the stub) |
| `src/entities/traffic.js` | AI traffic on the lane graph, parked cars |
| `src/entities/peds.js` | pedestrians, crossing crowds |
| `src/entities/player.js` | the player character, on-foot control, cameras, getting in/out |
| `src/game/police.js` | heat, patrol cars, busted |
| `src/game/missions.js` | story missions, side jobs, body shop, markers |
| `src/game/hud.js` | title screen, HUD, minimap, pause menu (DOM) |
| `src/game/audio.js` | all sound, synthesised (WebAudio) |

## Conventions
- Metres. **X = east, Z = south (north = −Z), Y = up.** Road surface y = 0, sidewalks/lots y = 0.15 (`CURB`).
- `yaw`: forward = `(sin yaw, cos yaw)` in (x, z); `object.rotation.y = yaw`; models face **+Z**. Left of forward = `(cos yaw, −sin yaw)`. Steering right decreases yaw. **Traffic drives on the left.**
- Every module: `export function init()` (may be async; called once, in the order env, ground, buildings, landmarks, props, signs, vehicles, peds, traffic, player, police, missions, audio, hud) and `export function update(dt)` (dt in seconds, already clamped ≤ 0.05; may be 0). main.js wraps both in try/catch, but do not rely on that.
- Update order in play: env, ground, buildings, landmarks, props, signs, player, traffic, peds, police, vehicles, missions, then `player.updateCamera`, audio, hud, then `env.render()`. On the title screen only world modules + traffic, peds, vehicles run (the city is alive behind the title) and main.js orbits the camera.
- World generation uses `rng(seed)` from util.js, never `Math.random()` — the city is identical on every load. `Math.random()` is fine for runtime effects.
- Shared state is `G` (`src/core/g.js`): `G.scene, G.camera, G.renderer, G.time` (sim seconds), `G.dt, G.mode` ('title'|'play'|'pause'), `G.clock.hour` (0..24), `G.env.{night 0..1, rain 0..1, wet 0..1, sunDir, fogColor}` (env.js writes, everyone may read — scale your emissive lights by `G.env.night`), `G.player`, `G.vehicles[]`, `G.peds[]`, `G.world.train`, `G.heat` (0..5), `G.money`, `G.quality`, `G.input`.
- Input: only through `G.input` actions (`act(name)`, `actHit(name)`, `moveX()`, `moveY()`, `throttle()`, `brake()`, `lookX/lookY`, `locked()`), see input.js. Keys: WASD/arrows move/drive, Shift run, Space handbrake/jump, F enter/exit, J or click punch, H horn, R radio, C camera, B look back, L lights, T side job, Enter/E accept, M map, Esc/P pause.
- Camera layers (`LAYER` in g.js): ground meshes (roads, sidewalks, water) `mesh.layers.set(LAYER.GROUND)`; particles/sprites that must not appear in the wet mirror `LAYER.FX`; everything else default. The main camera sees all three.

## Events (`G.on(name, fn)` / `G.emit(name, data)`)
| event | data | emitted by |
|---|---|---|
| `start` | – | main (title → play) |
| `pause` | boolean | main |
| `crash` | `{vehicle, other: Vehicle\|null, impulse (m/s), x, z}` | vehicles (impulse > 2) |
| `pedHit` | `{ped, vehicle\|null, by:'vehicle'\|'punch', x, z}` | peds |
| `carjack` | `{vehicle, wasDriver:'ai'\|'police'\|null}` | player |
| `enterVehicle` / `exitVehicle` | `{vehicle}` | player |
| `heat` | `{level 0..5, prev, reason}` | police |
| `busted` / `wasted` / `respawn` | `{x, z}` | police / player |
| `mission` | `{state:'start'\|'update'\|'pass'\|'fail', title, text, reward}` | missions |
| `cash` | `{amount, reason, total}` | `G.addMoney()` |
| `toast` | `{text, sub, ms}` | `G.toast()` |
| `horn` | `{x, z, vehicle}` | vehicles |
| `train` | `{x, z}` when a train passes the station | landmarks |

## Rendering rules and budget (target: 60 fps on an M1 MacBook at 1080p; must also run on a Chromebook at low quality)
- Materials: `MeshStandardMaterial` (or Lambert/Basic for emissive-only things). Colour textures sRGB. The renderer uses ACES tone mapping and bloom: emissive things that should glow use emissive colour × intensity 1.5–6; ordinary lit surfaces stay below 1.
- **Lights:** almost everything that glows is emissive + bloom, not a real light. Real lights allowed: env.js — 1 hemisphere + 1 directional (the only shadow caster); vehicles.js — 2 spotlights for the player's own car only; signs.js — a pool of at most 4 point lights moved to the signs nearest the camera. Nobody else adds lights. Street lamps, other cars' headlights, windows: emissive meshes + additive glow quads on the ground.
- **Draw calls:** whole frame under ~450 (the wet mirror renders the scene a second time). Merge static geometry (`mergeGeos`, `boxAt`, `tint` + `vertexColors`), use `InstancedMesh` for repeated things, share materials and texture atlases. One block of buildings = a handful of meshes, not hundreds. Set `frustumCulled` sensibly (merge per block so culling works).
- Triangles under ~1.5 M in view. Canvas textures ≤ 2048², create them once in `init()`. No per-frame allocations in `update()` (reuse vectors).
- Shadows: `castShadow` on buildings, vehicles, big props; `receiveShadow` on ground and buildings. Not on tiny props.
- Honour `G.quality`: `level` 'low'|'medium'|'high', `density` (0.4..1 crowd/traffic multiplier), `reflections`, `shadows`, `bloom`.
- Static solids register collision in `init()` with `addBox` / `addCircle` from layout.js (heights matter: things under 0.4 m do not block people, under 0.3 m do not block cars).

## Testing your module
- `./smoke.sh <yourtag> '<js>'` builds everything into its own folder and runs it in headless Chrome with WebGL. It prints build errors, page errors, module errors, renderer stats and ms/frame, and saves screenshots you can open with the Read tool. Read the header of `smoke.sh` for the API (`T.startGame()`, `T.step(n, dt)`, `T.view(px,py,pz, tx,ty,tz)`, `await shot('name')`, `log()`).
- Other modules are being written at the same time by other agents. If the build fails in a file that is not yours, wait a minute and retry; never fix someone else's file. Errors from other modules in the smoke output are not yours to fix.
- Budget: at most **6** smoke runs and at most **5** screenshots opened in total. Look hard at each screenshot: is it photographic? is anything flat, floating, z-fighting, too bright, pitch black? Fix what you see.
- Finish by running `node --check` on your file(s) and one final clean smoke run. Final report (plain text, under 200 words): what you built, exports added, known gaps, anything you needed from files you do not own.
