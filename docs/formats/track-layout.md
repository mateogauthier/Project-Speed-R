# Track layouts (`tracks/tNN/tNN.xds`)

Each track's layout file describes the track as a **graph of spline pieces** connected by **joins**. The short, medium and long layouts each pick a loop through that graph, and the file also lists the trackside **scenery** (speed-up pads, obstacles, adverts, streetlights). The file is an [XDS](xds.md) file; its recorded source name is `tNN.xml`.

Decoder: `decodeTrackLayout`, `layoutPath`, `evaluateSpline` and `sampleSpline` in [`xds-track.ts`](../../packages/formats/src/xds-track.ts). The extractor writes `tracks/tNN/layout.json` (decoded data plus each layout's driving order and lap length) and `tracks/tNN/layout_lines.glb`, debug lines that can be overlaid on the road in the viewer.

**Status:** PS2 files for all 6 tracks decode. All **18 layouts close into loops with gaps of at most 12 mm**, and the splines run along the centre of the baked road meshes (checked visually in the viewer). The Wii files use 108-byte pieces instead of 100 and aren't supported yet.

## Structs

All sizes are raw struct sizes; arrays are `{count, pointer}` in the raw data plus elements in the tail.

### Root (104 bytes)

| Offset | Type     | Field                   |
| ------ | -------- | ----------------------- |
| 0      | char[64] | source name (`t01.xml`) |
| 72     | array    | pieces                  |
| 80     | array    | joins                   |
| 88     | array    | layouts                 |
| 96     | array    | scenery                 |

### Piece (100 bytes)

| Offset | Type     | Field                                                                                        |
| ------ | -------- | -------------------------------------------------------------------------------------------- |
| 0      | char[32] | name (`track_piece_N`)                                                                       |
| 32     | char[16] | type: `none` (one spline), `split` (one input, two outputs), `join` (two inputs, one output) |
| 48     | array    | splines, one per branch; each is an 8-byte struct holding an array of points                 |
| 80     | u8 × 4   | flags; byte 81 marks a **jump** piece (see below)                                            |
| 84     | array    | profile keys                                                                                 |
| 92     | array    | samples (20 per spline)                                                                      |

The remaining fields hold zeros, `-0.0` and a runtime pointer.

**Jump flag** (byte 81, `TrackPiece.jump`): the executable's piece loader (`0x004fb150`) passes this byte to the piece object (via `0x00465b80`), and the driving code starts a guided jump on pieces that have it ([../executable/jumps-and-respawn.md](../executable/jumps-and-respawn.md)). On the PS2 files, t01–t06 have 1, 6, 10, 9, 9 and 10 jump pieces; every one is of type `none` with a single spline, whose path spans a gap in the baked road. The other three bytes are 0 or 1 and their meaning is unknown: byte 80 is 1 on exactly one piece per track, byte 82 on two pieces of t03, t04 and t05 (none elsewhere), and byte 83 on every piece except one each on t03, t04 and t05.

**Spline point** (40 bytes): `f32 t` (0..1), `position` (3 × f32), `tangent` (3 × f32), `up` (3 × f32, unit length). The curve is a **cubic Hermite spline**. Tangents are dPosition/dt over the whole spline, so between two points they're scaled by the `t` difference. `up` carries loops, but **not all of the banking**: the original turns it about the track direction by the profile keys' **roll** (below; [../executable/track-frame.md](../executable/track-frame.md)), and evaluates the spline by arc length, not by `t`. Use the road surface's normal for anything that touches the road.

**Profile key** (104 bytes; corrected 2026-12-07, full table in [track-profiles.md](track-profiles.md#profile-key-in-tnnxds-104-bytes)): `u32 branch` at 0, `f32 t` at 4 (a fraction of the spline's arc length), the profile name at 8 (`char[32]`, e.g. `P20F1`), a second profile name at 40 (`char[32]`, empty or a tube's roof), the **roll** at 72 (`f32`, half-turns: the track frame's up turns by π · roll about the direction; never wrap it), a has-frame byte at 76, and the stored end frame at 80 (Euler angles, 3 × f32, matrix Rx · Ry · Rz) and 92 (position). Every piece has keys at its start and end (split pieces have one end key per branch, join pieces one start key per branch); some have keys in between, without a stored frame. Profile names follow the pattern `P<width><kind><n>`: widths 10, 15, 20 and 30, kinds F, N, H, B and T. The profiles themselves are in `game/profile_dictionary.xds` ([track-profiles.md](track-profiles.md)). The decoder gives `branch`, `t`, `profile`, `roof`, `roll` and `frame` (null between the ends).

**Sample** (32 bytes): a position, a vector and two `0x7fffffff` values. Purpose unclear: the vector is the same in many samples.

### Join (104 bytes)

| Offset | Type           | Field                 |
| ------ | -------------- | --------------------- |
| 0      | char[32]       | name (`track_join_N`) |
| 32     | char[32] + u32 | from piece, connector |
| 68     | char[32] + u32 | to piece, connector   |

The connector numbers are small integers. They **don't** say which branch or end of the piece is used: the geometry contradicts that reading.

### Layout (40 bytes)

`char[32]` name (`short` / `medium` / `long`) and an array of 33-byte entries `{char[32] join, bool forward}`.

The joins are listed **in driving order**: each entry's piece-before (the join's from-piece if `forward`, else its to-piece) is the previous entry's piece-after, round the loop, on all 18 layouts. That is the original's append rule (`0x00462f10`, [../executable/race-rules.md](../executable/race-rules.md#building-it)), which drops an entry that doesn't chain; none is dropped. `forward = false` means the layout drives that join backwards (to → from); only the medium layouts of t03, t04 and t05 have such entries. Entry 0's piece-before is the original's start piece, with the start/finish line on it.

### Scenery item (204 bytes)

| Offset | Type           | Field                                                                              |
| ------ | -------------- | ---------------------------------------------------------------------------------- |
| 0      | char[32]       | name (`track_scenery_N`)                                                           |
| 32     | char[32] + u32 | piece, u32 (rarely non-zero)                                                       |
| 68     | f32            | `t` along the piece                                                                |
| 72     | char[64]       | type: `SPEEDUP`, `OBSTACLE`, `ADVERTISING`, `STREETLIGHT`                          |
| 136    | char[32]       | placement: `centre`, `midinnerleft/right`, `midouterleft/right`, `lowerleft/right` |
| 168    | 3 × f32        | offset (zero in all PS2 data)                                                      |
| 180    | 3 × f32        | rotation (one component set on 41 items)                                           |
| 192    | f32            | scale (1 on most items)                                                            |
| 196    | array          | path: world-space points (12 bytes each), e.g. the strip of a speed-up pad         |

## Resolving a layout's driving path

`layoutPath(track, "short")` returns the pieces in driving order, with the spline and direction of each:

1. **Order from the joins.** Orient each listed join by its `forward` flag and follow them from piece to piece around the loop, starting at entry 0's piece-after. Since the entries chain in listed order, step k is entry k's piece-after and the original's start piece is the last step (checked in `track-drive.test.ts`).
2. **Spline and direction from the geometry.** A piece entered through a reversed join isn't necessarily driven backwards, and the connector numbers don't identify branches. So each piece's state (which spline, which direction) is chosen so that consecutive pieces meet end to end. A small cyclic dynamic programme minimises the total gap around the loop; each piece has at most 4 states.

Medium layouts on three tracks drive 5–8 pieces backwards.

| Track           | Short   | Medium  | Long    |
| --------------- | ------- | ------- | ------- |
| T01 Thunderhead | 4.0 km  | 8.4 km  | 15.7 km |
| T02 Onuris      | 6.0 km  | 10.9 km | 19.8 km |
| T03 Fuji        | 11.5 km | 13.6 km | 20.8 km |
| T04 Aurora      | 9.1 km  | 13.9 km | 24.8 km |
| T05 Grand Prix  | 5.1 km  | 11.3 km | 23.9 km |
| T06 Skorost     | 6.8 km  | 12.1 km | 20.7 km |

These are lengths of the spline polylines in world units; one unit appears to be one metre, since the roads are 10–30 wide, matching the profile names.

## Relation to the baked road meshes

Each `geo/<dir>_<length>.nif` contains the **whole track network**, not just one layout: the `.trk` segment lengths total about the same for short, medium and long. That total is 5–7% below the sum of all spline lengths, and the baked data counts fewer pieces (e.g. 19 against 21), which is consistent with split and join pieces sharing road. A few splines have no baked road at all.

## Open questions

- Meaning of the join connector numbers and the samples.
- How the forward/reverse (`fwd_*` / `rev_*`) geo files relate to driving direction.
- (Answered 2026-12-07: the grid and the line are placed on the start piece by the executable, [../executable/race-rules.md](../executable/race-rules.md#start-grid). The painted start grid (from the `.trk` files) ends at the start of the layout's first piece; the line is 0.1 of the start piece before that.)
- (Answered 2026-12-07: the keys' roll turns the spline's `up`; see [../executable/track-frame.md](../executable/track-frame.md).)
- Scenery `offset`/`rotation`/`scale` semantics, and which model each scenery type uses.
