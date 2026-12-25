# Notes from the lead (written 12:10)

## peds — API already in src/entities/peds.js (its agent is still polishing)

```
/* STATIC PEOPLE API (v2) — clerks, cooks, customers, guards placed by the furnishing modules.
 *   spawnStatic(x, z, yaw, opts = {}) → handle (a ped-like object) or null (peds not ready / all 44 in use).
 *     x, z, yaw : where the person stands (sit: the seat centre; hips go there) and which way they face (models face +Z).
 *     opts.pose : 'stand' | 'counter' (behind a counter, hands forward on it at ≈0.95 m) | 'sit' (stool or bench: hips and
 *                 knees bent, feet down) | 'lean' (back to a wall, hands in pockets) | 'phone' | 'talk'. Default 'stand'.
 *     opts.y    : floor height (default CURB = street-level room floor). Upper rooms pass their floor y.
 *     opts.seatH: seat height above that floor for 'sit' (default 0.45; bar stools ≈ 0.72).
 *     opts.look : {outfit: 'clerk' | 'chef' | 'bartender' | 'suit' | 'casual' | 'student' | 'guard' | any walker
 *                 archetype ('office', 'casualW', 'nightW', 'host', 'street', 'elder', 'kid'), seed} — same seed = same person.
 *     opts.glance: true → the head turns toward the player when he is within 4 m.
 *   removeStatic(handle) — gone (safe to call twice).  setStaticPose(handle, pose, yaw?) — change pose / facing.
 *   staticCount() — how many are in use.
 * Statics never walk, are never recycled, breathe and shift a little, are not in G.peds (cars, police and punches ignore
 * them) and draw with the shared instanced meshes (no extra draw calls). They are drawn up to 70 m from the camera. */
```

## police — exports already in src/game/police.js (agent still running)

addHeat(amount, reason), clearHeat(), getUnits(), isEvading(), isStakeout(), getSearchArea(), getBustProgress(),
getHeli() → shared {x, y, z, yaw, beam, bx, bz, state} or null when the helicopter is not up. Event 'heli' {on, x, z}.
grep the file for when the helicopter comes out (heat level) before relying on it.

## Rules that came out of the reports

- Dealer display cars: set v.locked = true, v.owned = true, v.display = true. player.js will refuse to enter locked
  vehicles (lead adds it in stage 3); owned vehicles are never despawned by traffic.
- The sky deck floor is at y ≈ 86.4 m (not 70), h 3.21; the dealer is 4.4 m high.
- smoke: `VIEW=844x390 TOUCH=1 ./smoke.sh <tag> '<js>'` runs another screen size / a touch screen.
