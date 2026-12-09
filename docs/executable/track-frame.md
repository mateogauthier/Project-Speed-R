# The track frame

How the original builds the frame of the road at a point of a track piece: its point, its forward direction and its **rolled** up. The handling (`+0x200`, `+0x1f4`, `+0x2a4`), the one-tick-ahead frame, the respawn and the road-edge code all start from it. Layout file: [../formats/track-layout.md](../formats/track-layout.md); profiles: [../formats/track-profiles.md](../formats/track-profiles.md).

## Status

Read statically on 2026-12-07 and implemented the same day (`packages/formats/src/track-frame.ts`, used by `TrackGuide` and the handling; see [In the prototype](#in-the-prototype)). **Nothing here is confirmed in PCSX2.** Statements are marked **read** (seen in the function cited), **data** (checked on the six PS2 `tNN.xds` files and the baked roads of all 18 layouts with our own reimplementation) or **deduced**.

## Result in short

- The handling's track up is **not** the spline's up. It is the spline's up turned about the track direction by a **roll angle** that the piece's **profile keys** carry (read).
- The roll is stored in **half-turns**: the angle is π · roll (read; the π is the float at `0x005ebf50`). Between two keys it is blended with a **cosine ease** over the keys' `t` (read).
- The cross-section profiles **don't change the frame**. They only place points (the road edges, the respawn slots) inside it (read).
- The piece's own position and Euler angles (piece offsets 56 and 68) build a matrix that goes only to the piece's scene node (`0x0046a320`, node `+0xc0`..`+0xfc`). They play no part in the frame (read; they are zero on PS2, data).
- **Data**: at the 524 end keys that store a matrix (see below), the frame rebuilt from the spline and the roll matches the stored one on all six tracks: up within a median of hundredths of a degree per track and a worst case of a few degrees (t03), forward within a few degrees at worst (t06), position within about 0.015. Without the roll, the spline's up is off by up to about 60° there. This confirms the roll's unit and sign, the spline's up and tangent at the knots and the Euler order. It does **not** test the arc-length mapping or the cosine blend, because it only evaluates at t = 0 and 1 (where the game returns the stored matrix anyway).
- **Data** (2026-12-07, all 18 layouts, a sample every 4 m of every piece driven, jump pieces excluded, 58,260 samples): a ray cast along the rolled up from 3 m above the line always meets the baked road (`extracted/assets/tracks/tNN/geo/fwd_*.glb`), at a median 0.02 from the line (worst 0.48), and the road's normal there is a median 1.3° from the rolled up (99 % under 7.7°, worst 16.8°, three samples on t06 long `track_piece_7`). The alternatives do worse: a linear blend of the roll (median 2.2°, worst 32°), the cosine blend at the file's knot t instead of the arc fraction (worst 90°, 64 misses) and no roll at all (median 9.4°, worst 90°, 266 misses). So the cosine ease and the arc-length t are confirmed on the data, not only read.
- **Data**: rolls go past half a turn on several pieces and past a full turn on five (t01 `track_piece_22`, t02 `track_piece_55`, t03 `track_piece_18`, `_31`, `_37`), up to about two turns. They must be **interpolated raw and never wrapped**.
- The prototype's earlier "17–70°" between the road's normal and the spline's up in Onuris's corkscrew was partly a measuring artefact: ray casts along the spline's up reach the road from underneath in the inverted part (deduced from the ray casts above). The roll is what the spline's up was missing.

## Objects

- The car's **track follower** is `*(car+0x750)+0x19c` (read). Fields: `+0x6c` piece, `+0x70` branch (spline index), `+0x74` t, `+0x1c` a cached spline cursor.
- **t** runs 0..1 in the driving direction and is a **fraction of arc length**, not the file's knot t (read). On a reversed piece the piece's own parameter is 1 − t.
- `0x004dc220` copies piece, branch and t into the car (`+0x1d0`, `+0x1d4`, `+0x1d8`), after saving the old `+0x1dc` into `+0x2ec`. It then builds the frame described below and its inverse at `+0x240` (read).

### Runtime piece fields used here (read)

| Field              | Meaning                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `+0x1c`            | piece kind: 1 split, 2 join (meaning deduced, see [Shared keys](#shared-keys))                                                      |
| `+0x2c`            | table of spline objects, one per branch (0x24 bytes each: key count `+8`, keys `+0xc`, d-list `+0x10..+0x1c`, total length `+0x20`) |
| `+0x30 + i · 0x48` | a spline cursor per branch                                                                                                          |
| `+0x100`           | list of profile keys (inserted in t order by `0x00469bc0`)                                                                          |
| `+0x148`           | reversed flag. The frame and key-pair functions test it for == 1; `0x0046a520` tests ≠ 0                                            |

### Runtime profile key (0x58 bytes, built by `0x004fb150` from each 104-byte file key) (read)

| Runtime        | From the file key                    | Meaning                                                                                                                 |
| -------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `+0x00`        | i32 at 0                             | branch                                                                                                                  |
| `+0x04`        | f32 at 4                             | key t                                                                                                                   |
| `+0x08`        | name at 8, looked up by `0x00448ac0` | profile                                                                                                                 |
| `+0x0c`        | name at 40                           | second profile (a tube's roof), looked up only if the name is not empty; else null. Tested for non-null by `0x004dbbf0` |
| `+0x10`        | f32 at 72                            | roll, in half-turns                                                                                                     |
| `+0x14..+0x53` | Euler at 80, position at 92          | 4×4 matrix (row vectors): Rx · Ry · Rz with the position in row 3. Identity unless the flag is set                      |
| `+0x54`        | byte at 76                           | has-matrix flag                                                                                                         |

Data: the flag is set on all 524 end keys (t = 0 or 1) and never on a middle key. The second profile name is set on 33 keys; each pairs a profile of the `H` kind with one of the `T` kind (deduced: a tube roof; its use is not traced). The Euler order and the row-vector layout are confirmed by the end-key comparison (data).

## The spline

Functions `0x00115200` (build), `0x00115120`, `0x00114d70` (lengths), `0x001169c0` and `0x00116080` (evaluate) (read).

- Each 40-byte file point (t, position, tangent, up) becomes a 44-byte key: knot p (the file's t), arc fraction d, position, tangent, up. Keys are inserted in p order.
- **Arc length** (`0x00114d70`): each Hermite segment, with its tangents scaled by Δp = pB − pA, is measured with 8 chords. **Quirk**: the first sample (s = 1/8) uses only the linear term, position A + (1/8) · scaled tangent A; the samples at 2/8..8/8 use the full cubic. d = running length / total, the last d is forced to 1, and the total goes to `+0x20`. **Data**: the quirk moves the evaluated point by a median 2 mm, but by up to 0.93 m (and the up by up to 6°) on some pieces, so the prototype keeps it.
- **Evaluate at fraction t**:
  1. Find the segment around t, starting from the cursor's cached segment: below it, walk back while t ≤ d[i]; at or past its end, walk forward while d[i] < t.
  2. If |t − cached t| < 1e-6 (`0x005ebdf4`), keep the cached knot. Otherwise: t ≤ dA gives p = pA, t ≥ dB gives p = pB; in between, with D = (t − dA) · total, step s by 1/8 along the full cubic adding chord lengths until the running length passes D or s reaches 1, then p = pA + Δp · (s_prev + (1/8) · (D − len_prev) / (max(len, D) − len_prev)).
  3. u = (p − pA) / Δp. Position is the cubic at u; the tangent is its derivative, normalised.
  4. Up = lerp(upA, upB, u), made square to the tangent as (T × U) × T and normalised.
  5. Any vector shorter than 3e-38 (`0x005ebe8c`) becomes zero.

## Position and direction (`0x0046a520`) (read)

Evaluates the piece's cursor for the branch at t. On a reversed piece (`+0x148` ≠ 0 and the last argument 0) it evaluates at 1 − t and negates the tangent. Outputs: the track point (`+0x1e8`) and the track direction (`+0x1dc`). An optional distance output is t · total, or (1 − t) · total when reversed.

## The frame (`0x004693d0`, then `0x004476d0`) (read)

1. If the last argument is 0 and the piece is reversed (`+0x148` == 1), t′ = 1 − t, else t′ = t. Clamp t′ to [0, 1].
2. Walk the piece's keys in list order, keeping only those of the requested branch (or a shared branch-0 key, below). **B** is the first kept key after the first one with t′ ≤ B.t; **A** is the kept key just before B. So A.t ≤ t′ ≤ B.t, and A.t = t′ only at the first key. If there is no such B, the frame is the identity.
3. If t′ == A.t and A has a matrix, return A's matrix; otherwise the same test with B. On a reversed piece, rows 0 and 2 of the returned matrix are negated.
4. Otherwise blend the roll:
   - f = (t′ − A.t) / (B.t − A.t), or 0 when |B.t − A.t| < 1e-6 (data: no same-branch key gap is that small on PS2);
   - w = (1 − cos(π f)) / 2;
   - roll = A.roll + w · (B.roll − A.roll).
5. Evaluate the branch's spline at t′ for the point P, unit tangent T and square up U. On a reversed piece, negate T and the roll.
6. Build the matrix (`0x004476d0`, row vectors):
   - F = normalise(T), or (0, 0, 1) if its length is under 1e-6;
   - X = normalise(U × F), Y = normalise(F × X);
   - a = π · roll, U′ = sin(a) · X + cos(a) · Y;
   - X′ = normalise(U′ × F), Y′ = normalise(F × X′);
   - rows: 0 = X′, 1 = Y′, 2 = F, 3 = P.
7. The handling stores this matrix at `+0x200` (passing the follower's cursor). Track up `+0x1f4` = row 1; track side `+0x2a4` = up × direction.

Row 0 = up × forward points to the road's **left** (Y up, right-handed, as the assets are; for a car facing −Z it is −X). This agrees with [vehicle-handling.md](vehicle-handling.md)'s deduction for `+0x2a4`. The prototype's `CrossSection.x` is row 0.

### Shared keys

When the requested branch is not 0, a branch-0 key also counts for it if the piece kind (`+0x1c`) is 1 and the key's t is 0, or the kind is 2 and the key's t is 1 (read). Kind 1 is deduced to be a split and kind 2 a join:

- data: split pieces have one branch-0 key at t = 0 and keys for both branches at t = 1; join pieces have keys for both branches at t = 0 and only a branch-0 key at t = 1. Every two-spline piece of the six tracks follows the pattern of its `type` (`split` or `join`), so the prototype takes the kind from `type`;
- read: the walker `0x004faa80` uses exit branch 0 when leaving a kind-2 piece and walks both branches when entering a kind-1 piece.

The code that sets `+0x1c` hasn't been read.

## One tick ahead (`0x004dbbf0`) (read)

Runs only while |track point `+0x1e8` − car position `+0x164`|² ≤ `+0x640`, which holds `trackalign_max_distance` squared (the loader `0x004d4a10` squares it): within that distance of the track.

1. v = track direction `+0x1dc` · velocity `+0x1a0`.
2. Lookahead: the distance v · `trackalign_seconds_ahead_to_look` (`+0x63c`) is stored at `+0x3e8`. If v > 0, the forward walker `0x00464bb0` goes that far from the follower's (piece, branch, t); the first result is kept at `+0x3b8..+0x3c0`, and `0x0046a520` there gives the target point `+0x3dc` and direction `+0x3d0`. If the walk returns nothing, the function returns early (no one-tick frame or pitch this tick).
3. One-tick walk from the follower's t, by v · dt: forward with `0x00464bb0` if v ≥ 0, backward with `0x00464aa0` by −v · dt otherwise.
   - Forward step: t′ = t + d / total while t · total + d < total; past the end the rest goes to the next piece through `0x004faa80`.
   - Backward step: t′ = (t · total − d) / total while that is ≥ 0; past the start the rest goes to the previous piece through `0x004fa8d0`.
   - Neither moves if d isn't finite. Both append (piece, branch, t) entries; at a split, `0x004faa80` adds one per branch. Only the first entry is used.
4. The frame function there (with no cursor) gives forward `+0x3ec` (row 2), up `+0x3f8` (row 1) and point `+0x404` (row 3).
5. Track pitch `+0x2dc` = asin(clamp(`+0x1f4` · `+0x3ec`, −1, 1)) (`0x003af710` leads to an asin routine).

## Users of the profiles inside the frame

- **`0x00461900`** (respawn slot, read): takes the frame from `0x004693d0` (last argument 0, so on a reversed piece rows 0 and 2 are already negated: the driving frame); gets the key pair from `0x00465120` (with its own reversal: t or 1 − t, last argument 1) and orders it by t; lerps profile point i (profile `+0x24`, 12 bytes each) and its normal (`+0x28`) linearly with no clamp, using only the primary profile; builds a local basis from the normalised normal and the local forward (0, 0, 1) the same way as `0x004476d0`, with the point as row 3; and combines it with the track frame. Unlike the edge code (`0x004dac50`), nothing in the visible part swaps the points or negates their x on a reversed piece, so a slot stays on the same side of the driving direction either way (point 3 on the right). Only rows 0 and 1 of the product are visible in the decompile; the rest reaches `0x0014e3b0` on the stack. That profile points are in the **rolled** frame's local x/y is **deduced**, and fits the data: slot points 2, 3, 5 and 6 put that way lie on the baked road (median 0.06 from its surface, worst 1.0, over 232,870 samples).
- **`0x00465120`** (key pair, read): the same selection as the frame function, except that a key with t = 0 is never returned as B. With the last argument 0 on a reversed piece it uses 1 − t, and swaps the pair only when no pair was found.
- **`0x004dac50`** (handling, read): keeps profile points 1 and 7 (the road edges) at `+0x2c0` and `+0x2cc`, lerped with a factor clamped to [0, 1] from the key t's (1 − t on a reversed piece); on a reversed piece the two are swapped and their x negated. They stay in profile space. It also builds `+0x2b0`, the along-track direction at the car's place across the road: it starts as `+0x1dc`; when the two keys differ and one of the car flags `+0x4aa`, `+0x48b`, `+0x7a4..+0x7a7` is set, it is recomputed from the two keys' profiles with a roll-difference correction (sin(π f), the gp constants 0.1 and π/2); then, whenever the keys differ, it is pushed toward the next tick's forward (normalise(`+0x2b0`) + (`+0x3ec` − `+0x1dc`)) and renormalised. Details in [../formats/track-profiles.md](../formats/track-profiles.md#how-pieces-use-the-keys).

## Constants (read from the ELF)

gp = `0x005f3d70` (built by the crt0 at `0x00100198`/`0x001001ac` and copied into gp at `0x001001c0`).

| Address                    | Value | Use                                 |
| -------------------------- | ----- | ----------------------------------- |
| gp − 0x7f7c = `0x005ebdf4` | 1e-6  | cursor reuse, key gap, zero tangent |
| gp − 0x7e20 = `0x005ebf50` | π     | roll unit, cosine ease              |
| gp − 0x7ee4 = `0x005ebe8c` | 3e-38 | normalise cutoff                    |
| gp − 0x7f34 = `0x005ebe3c` | 0.1   | `0x004dac50`                        |
| gp − 0x7f60 = `0x005ebe10` | π/2   | `0x004dac50`                        |
| `0x005ec89c`               | 1.0   |                                     |

## Reproducing it from the files

The frame needs only the piece's splines and, from each profile key, its branch, t (offset 4) and roll (offset 72). The end keys' matrices (flag at 76, Euler at 80, position at 92) give exact frames at t = 0 and 1. To match the original's arc-length mapping exactly, copy the length-pass quirk. `profile_dictionary.xds` is needed only for the edge and slot points.

## Functions

| Address                                  | What it does                                           |
| ---------------------------------------- | ------------------------------------------------------ |
| `0x004693d0`                             | frame of a piece at (branch, t), with the rolled up    |
| `0x004476d0`                             | matrix from a direction, an up and a roll              |
| `0x0046a520`                             | track point and direction at (branch, t)               |
| `0x00465120`                             | the two profile keys around t                          |
| `0x00461900`                             | frame at profile point i (respawn slot)                |
| `0x004dc220`                             | the car's track frame (`+0x1d0..`, `+0x200`, `+0x240`) |
| `0x004dbbf0`                             | lookahead and one-tick-ahead frame, track pitch        |
| `0x004dac50`                             | road edges and along-track direction at the car        |
| `0x004fb150`                             | track loader: pieces, splines, profile keys            |
| `0x00469bc0`                             | inserts a profile key in t order                       |
| `0x00115200`, `0x00115120`, `0x00114d70` | spline build and arc lengths                           |
| `0x001169c0`, `0x00116080`               | spline evaluation at an arc fraction                   |
| `0x00464bb0`, `0x00464aa0`               | forward and backward walkers                           |
| `0x004faa80`, `0x004fa8d0`               | next and previous piece                                |
| `0x0046a320`                             | the piece's scene-node matrix (not the frame)          |

## In the prototype

- `packages/formats/src/track-frame.ts`: the spline cursor with the arc lengths and the first-chord quirk (`splineCursor`), the evaluation by arc fraction (`evaluateAtFraction`), the matrix from a direction, an up and a roll (`rolledFrame`), the stored key frames (`eulerRows`), the key pair with the shared keys (`keyPair`, kind from the piece's `type`) and the frame of a piece (`pieceFrame`). Tests: `packages/formats/test/track-frame.test.ts` (synthetic: roll, cosine ease, no wrapping, stored frames and reversal, shared keys, arc length; with data: every stored end frame rebuilt within 5° and 0.02).
- `TrackGuide` (`packages/game/src/track-guide.ts`) samples each layout piece by arc fraction from `pieceFrame`; its samples' up is the rolled up. `frameAt(distance)` gives the frame through the piece and its fraction (`place`), and the handling's frame at the car, one tick ahead and at the look-ahead target come from it (`Vehicle.trackFrame`), as does a jump piece's path (`pathAt`). Ours: the guide's distance along a piece, as a share of the piece's length along the guide, stands in for the follower's t (`0x003ec9c0`, `0x003ecc90` aren't read).
- The respawn's bank and slope rules judge this frame (`Recovery`), and the respawn puts the car on it at the chosen slot ([jumps-and-respawn.md](jumps-and-respawn.md)).
- Identity frame for a branch with fewer than two keys: ours gives the spline's frame without roll instead (no such branch on the PS2).
- With the rolled frame the two-car races on all 18 layouts went from 51 respawns to 1 (with the profiles' edges and respawn slots too), all cars finishing; the 35-respawn loop on Fuji long's inverted stretch is gone ([road-edges.md](road-edges.md#in-the-prototype)).

## Open questions

- Nothing is confirmed in PCSX2. The data checks test the knots (end-key matrices) and the baked roads of all 18 layouts (ray casts).
- The code that sets piece `+0x1c` hasn't been read.
- How the follower picks its piece and branch and updates t each tick (`0x003ec9c0`, `0x003ecc90`) and `0x004fa8d0` haven't been read in detail.
- The second profile name (runtime `+0x0c`) is not used by `0x00461900`. `0x004dbbf0` reads it as a flag: when both keys around the look-ahead target have one (a tube), a grind lock is released ([road-edges.md](road-edges.md#release-ahead-0x004dbbf0)). Other users aren't traced.
- The roll-difference correction of `+0x2b0` in `0x004dac50` isn't fully worked out.
- Which side profile +x lies on can't be told from the PS2 roads: every profile the keys name is symmetric. Row 0 (the matrix's own construction) is the reading the code implies; see [../formats/track-profiles.md](../formats/track-profiles.md#how-pieces-use-the-keys).
