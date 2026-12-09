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

The scenery items of the layout file (speed-up pads, obstacles, adverts, streetlights) belong to a piece and a branch (the item's u32 after the piece name). After loading the road, `0x004f95a0` collects every item whose branch bit is clear on its piece and removes it with `0x004f8990`. Our prototype doesn't place these items yet. Separately, the scenery models hold pieces for all of a track's layouts, and on t05 medium one (`START_GATES`' `mesh_510`, at 615 m) fills the road; the web app hides any scenery mesh that a short ray up from the driving line (0.5 to 3 m) meets (`apps/web/src/road-blockers.ts`, ours: the original's rule isn't read). Of the six tracks' medium layouts and t05 and t06's short and long ones, only that one is hidden.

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

A cap is a placed object at (piece, branch, `t`) on profile point **4** (the middle of the road):

1. The track frame at `t` on that branch, in the piece's **own** direction (the call asks `0x004693d0` to ignore the layout's reversal), as `pieceFrame` with `reversed = false` ([track-frame.md](track-frame.md)).
2. The two profile keys around `t` (`0x00465120`, our `keyPair`); point 4 and its normal from each key's profile, lerped by the place between the keys.
3. A local frame in the profile's plane: up = the normal, forward = the track's direction, side = up × forward; its origin is the point.
4. The object's own matrix (the half turn, when turned), then the local frame, then the track frame.
