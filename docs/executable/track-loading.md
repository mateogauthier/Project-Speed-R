# Track loading: the road of a layout and its caps

How the original sets up a track's road for one layout. Read statically from the PS2 executable (not yet confirmed in PCSX2). Implemented in `packages/game/src/end-caps.ts` (`endCaps`, `capMatrix`); the web app places the caps in `apps/web/src/main.ts` (`trackCaps`).

**In short:** the original does **not** remove the other layouts' road. It loads the layout's own baked road file, which already leaves out the forks and jumps the layout doesn't use, draws every piece in it (including plain pieces of other routes), takes the trackside items off unused branches, and puts caps on the open road ends and on tunnel mouths.

## Functions

| Address      | What it does                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `0x004fb710` | Track load: pieces (`0x004fb150`), joins (`0x004faca0`), layouts (entries appended by `0x00462f10`), scenery items            |
| `0x004f95a0` | Layout setup: marks each piece's used branches, loads the baked road, removes scenery items on unused branches, adds the caps |
| `0x00463020` | Is a piece touched by any of the layout's joins                                                                               |
| `0x00462920` | Does the layout drive branch _b_ of a piece (true on plain pieces)                                                            |
| `0x0046a780` | Sets or clears branch _b_'s bit in the piece's used-branch mask                                                               |
| `0x00465d10` | Loads one piece's segments from the baked road file                                                                           |
| `0x004f8990` | Removes one scenery item from the track's list and destroys it                                                                |
| `0x004f8b20` | Adds the caps                                                                                                                 |
| `0x00464ce0` | A plain piece's tunnel: the first and last `t` of its keys that have a roof (both −1 without one)                             |
| `0x0045c460` | Creates a placed object at (piece, branch, `t`) with a kind and a profile point                                               |
| `0x0045bb40` | Works out a placed object's world transform                                                                                   |

## The used branches

For every piece of the network, `0x004f95a0` sets one bit per branch in a mask on the piece:

- a plain piece: all its bits set if any join of the layout touches it, else clear;
- a split or join piece: bit _b_ set if the layout drives branch _b_. The original finds the branch from the layout's joins: the entry that enters the piece and the one that leaves it, through the connector objects the join loader made from the joins' connector numbers. Ours takes the spline `layoutPath` chose for the piece, which is the same branch on all 18 layouts (no cap lands on the driven road; checked in `end-caps.test.ts`).

## The road

`0x00465d10` loads each piece's segments from the layout's baked file (`geo/fwd_<layout>.nif` and its `.trk`). It skips a jump piece entirely, and a split or join piece with no used branch. Every other piece loads all of its segments, with no per-branch filter, and is attached to the scene.

The baked files agree with that: on all 18 layouts, the split and join pieces the layout doesn't drive and all jump pieces are missing from the file, while plain pieces of other routes are present (for example Thunderhead short: 19 of the network's 21 pieces). So **the extra road seen around a layout is the original's too**.

## Trackside items on unused branches

The scenery items of the layout file (speed-up pads, obstacles, adverts, streetlights) belong to a piece and a branch (the item's u32 after the piece name). After loading the road, `0x004f95a0` collects every item whose branch bit is clear on its piece and removes it with `0x004f8990`. The prototype places the obstacles ([Obstacles](#obstacles)) and draws the speed-up pads; the adverts and streetlights aren't placed yet. Separately, the scenery models hold pieces for all of a track's layouts, and on t05 medium one (`START_GATES`' `mesh_510`, at 615 m) fills the road; the web app hides any scenery mesh that a short ray up from the driving line (0.5 to 3 m) meets (`apps/web/src/road-blockers.ts`, ours: the original's rule isn't read). Of the six tracks' medium layouts and t05 and t06's short and long ones, only that one is hidden.

## The caps

`0x004f8b20` first removes any caps from an earlier setup (items of kinds 1 and 2), then goes through every piece of the network:

| Piece                             | Caps (`track_endcap` unless noted), as (branch, `t`)                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Jump                              | (0, 0); (0, 1) turned                                                                                  |
| Split or join, no branch used     | (0, 1) turned; (0, 0); (1, free end), turned on a split                                                |
| Split or join, one branch used    | (other branch, free end), turned on a split                                                            |
| Split or join, both branches used | none                                                                                                   |
| Plain piece with roofed keys      | `track_tunnelcap` at the first roofed key's `t`, turned, if it's above 0; at the last one's if below 1 |

A branch's free end is `t` = 1 on a split (its outputs) and `t` = 0 on a join (its inputs). "Turned" is a half turn (π) about the cap's own up, applied before its placement, so a cap at a piece's end faces back along the piece. The models are the ones the track's `resources.xml` names `track_endcap` and `track_tunnelcap`.

Caps go on every piece of the network, so a few sit where the neighbouring piece isn't in the layout's file (up to 44 m from any road on Thunderhead long). We place them all, as the original does.

## Placement (`0x0045bb40`)

Caps and scenery items (`SRTrackAttachedObject`) are placed objects at (piece, branch, `t`) on one of the profile's nine special points ([formats/track-profiles.md](../formats/track-profiles.md)): point **4** (the middle of the road) for a cap; for a scenery item the point its placement names, by the table at `0x00577c70`: `lowerleft` 0, `left` 1, `midouterleft` 2, `midinnerleft` 3, `centre` 4, `midinnerright` 5, `midouterright` 6, `right` 7, `lowerright` 8 (the profile's points `+0x24` and normals `+0x28`, `0x0046e280` and `0x0046e260`).

1. The track frame at `t` on that branch, in the piece's **own** direction (the call asks `0x004693d0` to ignore the layout's reversal), as `pieceFrame` with `reversed = false` ([track-frame.md](track-frame.md)).
2. The two profile keys around `t` (`0x00465120`, our `keyPair`); the point and its normal from each key's profile, lerped by the place between the keys.
3. A local frame in the profile's plane: up = the normal, forward = the track's direction, side = up × forward; its origin is the point.
4. The object's own matrix (the half turn, when turned), then the local frame, then the track frame.

Implemented in `packages/game/src/track-items.ts` (`placedMatrix`, `usedBranches`, `branchUsed`). A scenery item's own matrix (at `+0x44`, from its rotation, offset and scale) isn't read; no obstacle has any.

## Obstacles

Read. The layout's `OBSTACLE` items (162 on the six tracks, at points 2 to 6, all on branch 0; most on the long layouts, none on the short layouts of t01, t02, t03 and t05). The factory `0x0045df10` gives an item its physics by type: 6 an obstacle (`SRTrackAttachedObjectPhysicsObstacle`, table `0x005e73d0`), 7 a speed-up (table `0x005e7390`), 1 and 5 a static box (table `0x005e7350`, with two different sizes). Every track's resource list names the same model for it, `level_obstacle` (`tracks/generic/models/T99GOBS1.nif`: the pillar `GEO`, its four hull pieces `GEO_HULL_PIECES` lying over it, and three additive glow cards).

- **Set-up** (`0x0045d830`, `0x0045ddb0`): an ODE body at the item's transform, with a capsule's mass (density 1, radius 2, length 20) adjusted to a total of **300**, and a capsule geom of **radius 2 and length 20** turned a quarter turn about X (`0x005ec054`), so it stands along the item's up. Category `0x20000`, colliding with everything; the body starts disabled.
- **Contact** (`0x0045dd50` → `0x0045d480`): the car's contact callback asks the obstacle for each contact with a car ([vehicle-handling.md](vehicle-handling.md#contacts-0x0043ae70)); the answer 0 drops the contact, 1 makes it against the static world, 2 against the obstacle's body.
  - Already broken: the body is disabled, answer 0.
  - The driver's speed (`driver+0x78`) under **20**: answer 1, a fixed wall.
  - At 20 or more, the obstacle **breaks**: it's marked broken, its model is hidden, and the debris spawner `0x003f64d0` throws the hull pieces (lifetime 1.25 s; each piece's velocity is the speed times the driver's unit velocity, with a random −1 to 1 of the speed added on world x and z; at most 128 pieces at once, the oldest recycled). With d = min((speed − 20) / 80, 1): outside the zone (boost level 4) the bars' operation 2 takes `healthbar_max_obstacle_damage` · d health ([boost-and-car-fu.md](boost-and-car-fu.md#the-operations-0x004e4a50)); a world effect starts at the obstacle with strength max(0.5, d); for a human driver (`+0x4b0` bit 6) a camera effect of (constant `0x005ebe04` · d, d / 4) (deduced: shake); `Game/Impact_Pillar` plays at the car. Answer 2, or 0 in the zone.
- **Reset** (`0x0045dc30`): the broken flag back to its start, the body disabled, its velocities zeroed and its pose put back.

The respawn's **obstacle shift** ([jumps-and-respawn.md](jumps-and-respawn.md)) looks for items of type 6: the obstacles.

Implemented in `packages/game/src/obstacles.ts` (`TrackObstacles`: fixed capsules, the decision in a Rapier contact hook, the breaks applied to the cars between the step and their after-step; `Vehicle.obstacleHit`) and drawn by `apps/web/src/obstacle-meshes.ts`. Ours:

- On the breaking tick the car passes straight through (the original's one contact with the loose 300-mass body isn't modelled).
- The hull pieces are hidden on a standing obstacle (the visual's set-up isn't read), and they fall under 9.81 without turning or touching anything (the debris bodies' settings aren't read).
- The world effect, the camera shake and the respawn's obstacle shift aren't done; the AI doesn't steer round obstacles yet (`0x003db890`).
