# Road cross-section profiles (`game/profile_dictionary.xds`)

The road's **cross-section profiles**: closed or open 2D outlines that the game sweeps along each track piece's spline to build the road, and from which the driving code takes the road edges and the respawn slots. They live in `game/` (not per track): `profile_dictionary.xds`, plus `handmade_profile_splines.xds` and `handmade_profile_lods.xds`, which replace some lower levels of detail. The pieces of a track layout ([track-layout.md](track-layout.md)) name them in their **profile keys**. How the executable builds the track frame those points live in is in [../executable/track-frame.md](../executable/track-frame.md).

Decoder: `packages/formats/src/xds-profiles.ts` (`decodeProfileSplines`, `decodeHandmadeLods`); the runtime profile is built by `buildTrackProfile` (`track-profile.ts`). The extractor writes every profile of the dictionary at its finest level of detail, with its nine points, to `game/profiles.json` (`packages/extractor/src/track-profiles.ts`).

**Status:** structure read from the executable and checked on the PS2 files with `parseXds` on 2026-12-07, decoded and used by the prototype the same day; **nothing confirmed in PCSX2**. Marks: **read** (seen in the decompiled function cited), **data** (checked on the PS2 files), **deduced**. The Wii files weren't examined.

## Files

All three are [XDS](xds.md) files.

- `profile_dictionary.xds`: one section per profile, each of **class 17**, version 1, with one 104-byte object, a generic NURBS spline (below). 68 profiles (data).
- `handmade_profile_splines.xds`: the same class-17 spline, 24 of them (data).
- `handmade_profile_lods.xds`: one section of **class 7**, version 1, with 22 objects of 76 bytes (data).

All 100 class-17 sections on the disc are 104 bytes (see [xds.md](xds.md)), so the HUD's splines are probably the same class (deduced).

## Structs

### NURBS spline (class 17, 104 bytes)

The loader `0x00113710` accepts only class word `0x111` and builds a 0xc0-byte spline object with `0x001137c0` (name `+4`, control points `+0x18`, knots `+0x28`), stored in the resource's name map (read).

| Offset | Type        | Field                                                                                                                                                        |
| ------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0      | char[32]    | name                                                                                                                                                         |
| 32     | u32         | degree. Always 1 (data); copied to `+0xac` (read)                                                                                                            |
| 36     | u32         | point count − 1 (data); not read (read)                                                                                                                      |
| 40     | f32         | polyline length (matches the points' polyline to 1e-3, data); copied to `+0xb0` (read)                                                                       |
| 44     | array       | control points, vec3 (z always 0, data), read by `0x00113e50`                                                                                                |
| 52     | u32 + array | weights: an extra u32 (equal to the count, data) then the array; all 1 (data). Walked with the point count and passed with each point to `0x001119b0` (read) |
| 64     | array       | knots: points + degree + 1, clamped, from 0 to the value at 84 (data); into `+0x28` (read)                                                                   |
| 72     | array       | optional vec3 array, each ×100 and normalised into `+0x48` (read); empty in every profile file (data)                                                        |
| 80     | u32         | copied to `+0xb4` (read); always 0 (data)                                                                                                                    |
| 84     | f32         | parameter end = last knot (data); copied to `+0xb8` (read)                                                                                                   |
| 88     | char[8]     | unit name (`meter`); not read                                                                                                                                |
| 96     | 8 bytes     | zeros                                                                                                                                                        |

"array" is `{u32 count, pointer}`, elements in the section's tail. After streaming, `0x00113a20` calls `0x00110cf0` on every spline with the resource's value at `+0x58` when it is positive (deduced: the optional `aproximation_res` that the resource's parameter string documents).

**Profile groups** (data):

- 38 profiles have 35 points and are **closed**. 36 of them start at the underside centre (x = 0), reach the top centre at index 17 and have uniform clamped knots. Two (`P20W1R`, `P20W1L`) are closed too but start off-centre and have non-uniform knots and a parameter end other than 1.
- 30 profiles named `*_F1R` / `*_F1L` have 3 points and are **open**.
- The handmade splines have 13 to 25 points, are closed and have non-uniform knots.

Profile names follow `P<width><kind><n>` (widths 10, 15, 20, 30; kinds include F, N, H, B, T, W), with `R`/`L` variants.

### Handmade LOD record (class 7, 76 bytes)

Read by `0x0046f840` (class word `0x107`, 0x4c-byte records) (read).

| Offset | Type     | Field                                                                       |
| ------ | -------- | --------------------------------------------------------------------------- |
| 0      | char[32] | profile name                                                                |
| 32     | u32      | LOD index (1 in all 22, data); not bounds-checked (read)                    |
| 36     | char[32] | spline name in `handmade_profile_splines` (equal to the profile name, data) |
| 68     | array    | f32 per spline point: its `u`, rising from 0 to 2 (data)                    |

### Profile key in `tNN.xds` (104 bytes)

Corrects the key described in [track-layout.md](track-layout.md#piece-100-bytes) (where offset 8 was read as one `char[64]` name). The piece's key array is at piece offset 84.

| Offset | Type       | Field                                                                                                                                                                                                                                           |
| ------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | u32        | branch (0 or 1). Set to 1 only on pieces with two splines (data)                                                                                                                                                                                |
| 4      | f32        | t along the piece, 0..1                                                                                                                                                                                                                         |
| 8      | char[32]   | profile name                                                                                                                                                                                                                                    |
| 40     | char[32]   | second profile name: empty, or (33 keys, data) a `T`-kind profile next to an `H`-kind first profile: a tube's roof (deduced). Looked up only when not empty (read); the look-ahead's enclosed test reads whether it is set (`0x004dbbf0`, read) |
| 72     | f32        | **roll**, in half-turns: the angle is π · roll (read). Can exceed a full turn; never wrap it (data)                                                                                                                                             |
| 76     | u8 + 3 pad | has-matrix: 1 on exactly the keys at t = 0 or 1 (data)                                                                                                                                                                                          |
| 80     | f32 × 3    | Euler angles (radians), x, y, z; matrix Rx · Ry · Rz, row vectors (read; confirmed by matching, data)                                                                                                                                           |
| 92     | f32 × 3    | position, equal to the spline's end point (data)                                                                                                                                                                                                |

## Loading (read)

- `0x00449f70` opens `game/roadbuilder_settings.xml` and runs `0x00448f20` then `0x00448dc0`.
- `0x00448f20` reads the road-builder settings (`num_trackpiece_lods`, `trackpiece_physics_lod`, `max_trackpiece_segment_length` and, per LOD, `track_profile_lod%d`, `sample_rate_ws`, `max_sample_distance_ws`, `base_tangent_variance_deg`, `vert_tangent_variance_deg`, `torsion_variance_deg`, `max_spline_offset`, `lod_distance_ws`) into the object at `0x005edcac`. Then `num_profile_lods` and `profile_tangent_variance_deg_lod%d`, which `0x0046f360` stores at `0x005ede78` (count) and `0x005ede7c` (array).
- `0x00448dc0` finds the `profile_dictionary` resource (`0x0044a000`) and, for each spline in it, builds a 0x30-byte **SRTrackProfile** (`0x0046eca0`) into the map at `0x005ff9f0`. It then loads `handmade_profile_lods` (resource type `SRTrackProfileHandmadeLODResource`, factory `0x0046f740`, load `0x0046f970`) if present.
- `0x0046f840`, per record: if the profile name doesn't exist exactly (`0x00448a60`) it logs and skips the record. Otherwise it replaces that profile's LOD with `0x0046db90` from the named handmade spline: every spline point, `u` from the record, v = 0; each normal is −normalise(c_prev + c_cur) with c = segment × a fixed axis (`0x0057f5f8`); the first normal is the raw, unnormalised first cross product.
- **Lookup by name** (`0x00448ac0`): the map first. If that fails, a few legacy names map to fixed profiles, and other names starting with `P` get a `1` inserted at index 4 (when the second-to-last character is `S`) or appended, with a "translating old profile name" log. Returns null if nothing matches. The exact arguments of the string call were not re-checked.

## The runtime profile (read)

SRTrackProfile (0x30 bytes, vtable `0x005e75b8`; destructor `0x0046ebc0` frees everything but `+0x2c`):

| Offset  | Content                         |
| ------- | ------------------------------- |
| `+0x04` | per-LOD vertex arrays           |
| `+0x08` | per-LOD vertex counts           |
| `+0x0c` | byte set to 1 (meaning unknown) |
| `+0x10` | LOD count (`num_profile_lods`)  |
| `+0x14` | name                            |
| `+0x24` | 9 special points (vec3)         |
| `+0x28` | their 9 normals (vec3)          |
| `+0x2c` | their 9 distances (f32)         |

**Vertex** (48 bytes): position (3 f32), normal (3), u, v (= 0), then 4 floats copied from `0x0057dd90`. That address is zero in the ELF, so it's set at run time (deduced: a white colour).

**Building a LOD** (`0x0046eca0`), with c = cos(`profile_tangent_variance_deg` of the LOD in radians; `0x005ebe44` = π/180):

- For control point i = 0 … n−2, with d = normalise(p[i+1] − p[i]), the point is **kept** if nothing has been kept yet, if i == n >> 1, or if d · (direction at the last kept point) < c. The last point is always kept.
- Normal = normalise(n_prev + n_cur), with n = (−d.y, d.x, 0) and n_prev starting at (0, −1, 0). The last point takes the last kept segment's normal, unaveraged.
- **u** goes by control-point index, kept or not. Profiles of exactly 35 points use an 18-entry table (`0x005b84c0`) rising from 0 at index 0 to 1 at index 17, and 2 − table on the way back; the last point gets 2. The table is i / 16 rounded to three decimals (within 0.002) for i ≤ 3, (i − 1) / 16 for i ≥ 5, and 0.239 at index 4, just below index 5's quarter, so points 4 and 5 (a corner) nearly share their u (`tableU` writes it as that formula). Other counts use u = i / 17 (`0x005ebf3c`), so the last point gets (n − 1) / 17. This matches the road texture's U ([trk.md](trk.md)): 0 at the underside centre, 1 at the top centre.

**The 9 special points** (`0x0046e2a0`, from LOD 0):

| Index      | Point                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0          | the vertex with the smallest x among those with y < 0                                                                                             |
| 1          | the vertex with the smallest x among those with y ≥ the highest y on the x < 0 side (an edge)                                                     |
| 4          | the origin (0, 0): the code records the last vertex with \|x\| < 1e-6 and y > −1 (the top centre) as its index, but stores (0, 0, 0) as the point |
| 7          | the vertex with the largest x among those with y ≥ the highest y on the x > 0 side (an edge)                                                      |
| 8          | the vertex with the largest x among those with y < 0                                                                                              |
| 2, 3, 5, 6 | at x = −0.7·\|x₁\|, −0.35·\|x₁\|, +0.35·\|x₇\|, +0.7·\|x₇\| (index table `0x00577ca0`)                                                            |

- Points 2, 3, 5 and 6 take the highest y over the segments that span their x, starting from −FLT_MAX; if none spans it, the point stays at (0, −FLT_MAX, 0). Their normal is normalise(segment × the axis at `0x0057f5f8`). Points 0, 1, 4, 7 and 8 get the constant at `0x0057f5e8` (zero in the ELF; deduced: up).
- Distances (`+0x2c`) are unsigned lengths from the centre vertex: exact for 0, 4 and 8. For 2, 3, 5 and 6 the code mixes up the segment ends (on the left it uses f where 1 − f is right; on the right it uses the next segment), so they're off the true arc length. Index 1 uses a loop counter that has run to the end, giving the length to the end plus one step past the array: an original bug or a misreading.
- So the respawn slot order 4, 3, 5, 2, 6 (`0x005bfbf0`, [jumps-and-respawn.md](../executable/jumps-and-respawn.md)) is the centre, then ±0.35 and ±0.7 of the half-width.
- Accessors: `0x0046e280` (point), `0x0046e260` (normal), `0x0046e240` (distance), `0x0046e140` (LOD-0 position at u, linear between the bracketing vertices, the last vertex past the end).

## How pieces use the keys

- `0x004fb150` turns each file key into a 0x58-byte runtime key ([../executable/track-frame.md](../executable/track-frame.md#runtime-profile-key-0x58-bytes-built-by-0x004fb150-from-each-104-byte-file-key-read)), and `0x00469bc0` inserts it before the first key with a larger t (read).
- **Frame**: the roll is blended between the two keys around t with a cosine ease and turns the spline's up about the track direction. The profiles themselves don't change the frame ([../executable/track-frame.md](../executable/track-frame.md)).
- **Axes**: profile x lies along the frame's row 0 = up × forward, which points to the road's **left**; profile y along the rolled up; profile z along the track. So point 1 (smallest x) is the **right** edge and point 7 the left. The matrix products imply it (deduced); the data can't tell the sides apart, since every profile the PS2 keys name is symmetric (`F`, `N`, `B`, `H`, `T` kinds; the `SR`/`SL`, `W1R`/`W1L` and `_F1R`/`_F1L` ones aren't used). **Data** (2026-12-07, all 18 layouts, every 4 m): put this way, the edge points lie on the baked road's edges (0.3 m inside them is road at the edge's height and 1.5 m outside is not, on 98 % of 58,260 samples), so the profiles are in the track's units; and the profile's u at points across the road equals 2 − the road texture's U (138,454 points, median difference 0.001, worst 0.07). So the texture runs the other way from u, as [../executable/road-edges.md](../executable/road-edges.md#what-u-is) had deduced from the edge code alone.
- **Road contact** (`0x004731a0`, the car's `SRTrackSplineGeom` at its place; [road-contact.md](../executable/road-contact.md)): the LOD vertex lists of the two keys are used directly when the profile is the same; otherwise `0x00447f50` merges them by u (comparing uA with r · uB, r the ratio of the u spans) and inserts interpolated vertices, giving nA + nB − 2 vertices (`0x00448890`). `0x004488b0` then lerps position, normal (renormalised), u and v by the key fraction. Roofs are blended only when both keys have one. How the drawn road's rings are spaced along the piece wasn't read.
- **Handling** (`0x004dac50`, read): the road edges at the car (`+0x2c0`, `+0x2cc`) are points 1 and 7 lerped by the clamped key fraction, swapped with x negated on a reversed piece, in profile space. When the two keys differ and one of the car flags `+0x4aa`, `+0x48b`, `+0x7a4..+0x7a7` is set, the along-track direction at the car's place across the road (`+0x2b0`) is rebuilt: p0 and p1 are the LOD-0 positions at the car's u (`+0x2bc`) on the earlier and later key; Q = p0 + 0.1 · (p1 + (0, 0, w · Δt) − p0), w being the float at `+0x20` of the branch's spline object (its length); if the rolls differ, Q is turned about profile z by an angle made of 0.1, π · Δroll, π/2 and sin(π · f); the direction normalise(Q − p0) is taken to world space with the frame at `+0x200`. Whenever the keys differ, the result is then mixed with (`+0x3ec` − `+0x1dc`) and renormalised. This correction isn't fully worked out.
- **Respawn** (`0x00461900`, read): lerps point i and its normal between the two keys (unclamped), builds a local frame (forward = profile +z, X = normalise(n × z), Y = normalise(z × X), origin = the point) and composes it with the piece's frame at t, as `0x004693d0` gives it for the driving direction (on a reversed piece, rows 0 and 2 negated). Unlike the edges, the point is neither swapped nor its x negated on a reversed piece, so each slot keeps its side of the driving direction. Every profile in use is symmetric, so the data can't tell this apart from the mirrored reading. Only the primary profile is used.

## In the prototype

- `profiles.json` holds LOD 0 only (the driving code uses no other); the hand-made LODs are decoded but not written. The legacy name lookup isn't implemented: every key's names are in the dictionary (data).
- The road edges, `u`, the enclosed test and the respawn slots read the profiles through `packages/game/src/profile-section.ts` ([../executable/road-edges.md](../executable/road-edges.md#in-the-prototype)). Between two keys with different profiles, `u` comes from an outline made by sampling both at every vertex u of either and lerping by the key fraction (ours; the original's mesh merge is outlined above).

## Open questions

- The byte at SRTrackProfile `+0x0c`; NURBS field 80 and the vec3 array at 72.
- The run-time constants at `0x0057dd90`, `0x0057f5e8` and `0x0057f5f8` (deduced: white, (0, 1, 0) and (0, 0, 1)).
- The sign convention (profile +x = road left) is deduced.
- The full sweep in `0x004731a0` (only needed to rebuild meshes rather than use the baked ones).
- Whether the index-1 distance quirk is real.
- What `P20W1R`/`P20W1L` are for, and whether the 35-point u table suits their off-centre start.
- Whether anything but the enclosed test reads the second profile name.
- The Wii's profile files and keys.
