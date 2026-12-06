# Environment physics (`tracks/tNN/physics/*.xds`)

Collision shapes for each track's surroundings: terrain, walls, props. They're stored as [XDS](xds.md) files and listed in each track's `physics_resources.xml` under these resource names:

| File                                              | Resource name | Contents                                 |
| ------------------------------------------------- | ------------- | ---------------------------------------- |
| `tNN_phx_ground*_hf.xds` (Aurora also `_dome_hf`) | same as file  | terrain heightfields                     |
| `tNN_phx_props.xds`                               | same as file  | props                                    |
| `tNN_phx_props_nokill.xds`                        | `CONCRETE`    | props that apparently don't destroy cars |
| `tNN_phx_props_nodmg.xds`                         | `NOHURT`      | props that apparently cause no damage    |
| `t03_phx_splash.xds` (Fuji)                       | same as file  | probably water                           |

The names suggest damage classes; how they apply in gameplay isn't established.

Decoder: `decodePhysics`, `rotationMatrix` and `heightfieldPoint` in [`xds-physics.ts`](../../packages/formats/src/xds-physics.ts). The extractor writes `<file>.physics.json` and a wireframe `<file>.glb` next to each file, colour-coded: red for props, orange for `nokill`, blue for `nodmg`, green for terrain and cyan for splash. Load them in the viewer together with the track's scenery and road.

**Status:** all 504 shapes in the PS2 data decode: 406 boxes, 52 capsules, 17 spheres, 15 convex hulls and 14 heightfields. The conventions below were checked against the driving lines of every layout and against the visible scenery, and with them a car completes a lap of Thunderhead with all colliders loaded.

## Layout

The root object (52 bytes) holds the object name as a string and an array of shapes. Each shape is a 100-byte struct: one layout shared by all shape types, with unused fields left zero. Its tail holds two strings (the type, and a second one that's empty everywhere, probably a material) and 5 arrays.

| Offset | Type    | Used by                           | Field                                         |
| ------ | ------- | --------------------------------- | --------------------------------------------- |
| 8      | array   | convex                            | triangles: 3 × u16 vertex indices             |
| 16     | array   | convex                            | vertices: 3 × f32, world space                |
| 24, 28 | u32 × 2 | heightfield                       | columns, rows (64 × 64; 16 × 16 for the dome) |
| 40     | array   | heightfield                       | samples: **signed** 16-bit, row-major         |
| 56     | f32     | capsule, sphere                   | radius                                        |
| 60     | f32     | capsule                           | length of the cylindrical part (local Z)      |
| 64     | f32 × 3 | box                               | size (full edge lengths)                      |
| 64     | f32 × 3 | heightfield                       | size X, height scale, size Z                  |
| 76     | f32 × 3 | box, capsule, heightfield         | rotation (Euler, radians)                     |
| 88     | f32 × 3 | box, capsule, sphere, heightfield | position (heightfields: the unrotated corner) |

Array slots 32 and 48 are always empty.

## Conventions and evidence

Several conventions aren't stated in the data. Two objective checks settle them:

- **The driving line must be clear.** Points 2 m and 3.5 m above every layout's driving line (and 3 m to each side) must not be inside a solid shape, and the road must not be under the terrain.
- **Terrain must match the scenery.** Heightfield samples, placed in the world, should lie on the visible ground of the track's scenery models (checked by ray casts).

The findings:

- **Heightfield samples are signed.** Height is `position.y + sample × heightScale`. Read as signed, neighbouring samples differ far less than when read unsigned (e.g. Fuji: 1,386 against 3,346 on average). Signed samples are also what PhysX heightfields use. Aurora's dome is the exception: 3 of its 256 samples sit just below 32,768, probably hole or edge markers.
- **Heightfields:** columns run along +X and rows along +Z from the position, which is the grid corner _before_ rotation. The rotation turns the whole field, position included, about the world origin: world = R · (position + local). Unrotated fields (Thunderhead) match the scenery to a median of 0.0 m. Of the rotated ones, Grand Prix's terrain (45° about Y) matches to 0.0 m this way and is 75 m off when rotated about its corner, and Aurora's dome (a half turn about X) only covers the track this way. With this convention, terrain lies within car height above the road at only three spots over all 18 layouts (all short, likely tunnel mouths).
- **Boxes store their full size**, not half extents. With half the stored values as half extents, no driving-line point of any layout is inside a box; read as half extents, thousands are, including the slab over Thunderhead's tunnel, which closed the tunnel off.
- **Capsules lie along local Z.** Along Z, no driving-line point is inside a capsule; along local Y (the earlier reading) 373 are.
- **Rotations apply X, then Y, then Z** (R = Rz · Ry · Rx). With boxes at their true size, this is the only one of the 12 orders and sign conventions that leaves every driving line clear (the next best leaves 52 points inside boxes).

## Open questions

- The meaning of the damage classes (`CONCRETE`, `NOHURT`, plain props) and of `splash`.
- Whether the second string is a material, and how terrain friction is defined.
- The 3 out-of-range dome samples (holes?).
