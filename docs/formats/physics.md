# Environment physics (`tracks/tNN/physics/*.xds`)

Collision shapes for each track's surroundings: terrain, walls, props. They're stored as [XDS](xds.md) files and listed in each track's `physics_resources.xml` under these resource names:

| File                                              | Resource name                                                                     | Kind in the original | Contents             |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------- | -------------------- |
| `tNN_phx_ground*_hf.xds` (Aurora also `_dome_hf`) | `environment_physicsN` or `environment_physics_N`; on Grand Prix, the file's name | wrecks a car         | terrain heightfields |
| `tNN_phx_props.xds`                               | the same kind of name                                                             | wrecks a car         | props                |
| `tNN_phx_props_nokill.xds`                        | `CONCRETE`                                                                        | solid                | props                |
| `tNN_phx_props_nodmg.xds`                         | `NOHURT`                                                                          | solid, soft contact  | props                |
| `t03_phx_splash.xds` (Fuji)                       | `WATER`                                                                           | not solid            | water                |

The parser is `parsePhysicsResources` in [`physics-resources.ts`](../../packages/formats/src/physics-resources.ts); every physics file of every track is listed exactly once. See [How the original uses them](#how-the-original-uses-them).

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

- **The cell diagonal** isn't settled by the data. Splitting each cell from (c + 1, r) to (c, r + 1), as `shapeCollider` does, leaves terrain more than 0.3 m above the road at 59 of about 192,000 road points (every 10 m along the 18 layouts, 8 m either side of the line); the other diagonal leaves 104. Neither clears the road: with cells of 13–117 m, the terrain can't follow a road cut into a hillside or a tunnel mouth, and at some points it crosses the whole road (Fuji short at 10,936 m; Skorost medium at 11,394 m, from 5 m under the road at its left edge to 5 m over it at its right).

## How the original uses them

Read statically in the executable; not confirmed in PCSX2. See [executable/vehicle-handling.md](../executable/vehicle-handling.md#contacts-0x0043ae70) and [executable/jumps-and-respawn.md](../executable/jumps-and-respawn.md#wrecks).

- The loader (`0x003fb6c0`) puts every shape of a file, heightfields included, in the world's scenery space, with a collision category from the file's **resource name**: a name that starts with `WATER`, `CONCRETE` or `NOHURT` gets that kind, any other name the default kind. The file names and the shapes' second string play no part.
- Only a car's two **scenery spheres** collide with these shapes; its capsules touch only the road and other cars, and its wheel rays only the road.
- The contacts: `WATER` has no physical effect (it only marks the car as splashing; deduced); `CONCRETE` and the default kind bounce (0.5) without friction; `NOHURT` is a soft contact without friction. **A scenery sphere that touches default-kind scenery, plain props or terrain, wrecks the car.**
- So Fuji's water boxes aren't solid. One of them covers the road of Fuji short from about 2,910 m, its top 0.46–0.51 m above the asphalt: solid, as the prototype first built it, it held cars still on the road.

In the prototype, `sceneryFromResources` and `createTrackWorld` (`packages/game`) build each file as its kind; see [gameplay/vehicle-physics.md](../gameplay/vehicle-physics.md#scenery).

## Open questions

- What `CONCRETE`'s extra call (`0x00439c10`) does, and the splash flags.
- Whether the second string is a material, and how terrain friction is defined.
- The cell diagonal (above), and whether the original's terrain really crosses the road where ours does.
- The 3 out-of-range dome samples (holes?).
