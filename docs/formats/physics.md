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

**Status:** all 504 shapes in the PS2 data decode: 406 boxes, 52 capsules, 17 spheres, 15 convex hulls and 14 heightfields. Checked visually on Thunderhead: the heightfield follows the stadium bowl under the track, and boxes enclose the statue, gantries and towers.

## Layout

The root object (52 bytes) holds the object name as a string and an array of shapes. Each shape is a 100-byte struct: one layout shared by all shape types, with unused fields left zero. Its tail holds two strings (the type, and a second one that's empty everywhere, probably a material) and 5 arrays.

| Offset | Type    | Used by                           | Field                                         |
| ------ | ------- | --------------------------------- | --------------------------------------------- |
| 8      | array   | convex                            | triangles: 3 × u16 vertex indices             |
| 16     | array   | convex                            | vertices: 3 × f32, world space                |
| 24, 28 | u32 × 2 | heightfield                       | columns, rows (64 × 64; 16 × 16 for the dome) |
| 40     | array   | heightfield                       | samples: **signed** 16-bit, row-major         |
| 56     | f32     | capsule, sphere                   | radius                                        |
| 60     | f32     | capsule                           | height of the cylindrical part (local Y)      |
| 64     | f32 × 3 | box                               | half extents                                  |
| 64     | f32 × 3 | heightfield                       | size X, height scale, size Z                  |
| 76     | f32 × 3 | box, capsule, heightfield         | rotation (Euler, radians)                     |
| 88     | f32 × 3 | box, capsule, sphere, heightfield | position (heightfields: the grid corner)      |

Array slots 32 and 48 are always empty.

## Conventions and evidence

Four conventions aren't stated in the data. These were derived as follows:

- **Heightfield samples are signed.** Height is `position.y + sample × heightScale`. Read as signed, neighbouring samples differ far less than when read unsigned (e.g. Fuji: 1,386 against 3,346 on average). Signed samples are also what PhysX heightfields use. Aurora's dome is the exception: 3 of its 256 samples sit just below 32,768, probably hole or edge markers.
- **The heightfield position is the grid corner**, with columns along +X and rows along +Z. This fits the track's bounding box and the visual check.
- **Boxes store half extents.** Boxes drawn that way enclose the matching scenery (statue, gantries).
- **Rotations apply X, then Y, then Z** (R = Rz · Ry · Rx). Among the 168 multi-axis boxes near the road, this order aligns best with the road's tangent and up vector: 42 boxes almost perfectly aligned, against 30 for the next-best order. The evidence is moderate; recheck against the game when collisions are implemented.

## Open questions

- The meaning of the damage classes (`CONCRETE`, `NOHURT`, plain props) and of `splash`.
- Whether the second string is a material, and how terrain friction is defined.
- The 3 out-of-range dome samples (holes?).
