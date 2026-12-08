# Camera

How the original game's chase camera follows the car, read from `SLUS_218.12`. The class is `SRVehicleCameraUpdater`, configured by the entries of `game/cameras.xml` (`SRVehicleCameraUpdaterConfig`, keys in [../formats/settings-xml.md](../formats/settings-xml.md#camerasxml)). Our implementation is `packages/engine/src/chase-camera.ts`.

## Status

Read statically on 2026-12-06. The local-model loop annotated the 197 functions around the camera and drafted a page; a reviewer then read the key functions (listed under [Functions](#functions)) and rewrote the page. **Nothing here is confirmed in PCSX2 yet.** Each statement is marked:

- **read**: seen in the code of the function cited;
- **deduced**: follows from the code plus the data or the strings, but isn't stated directly;
- **assumed**: not read yet; our implementation picks the stated behaviour.

The model's draft had the follow model, the clearance step and most constructor defaults wrong (see [Review notes](#review-notes)); every rule below was checked against the code.

## Objects

- The **updater** (one per player, read):
  - `+0x304`: the current config.
  - `+0x310` and `+0x314`: the count and the array of all configs, in file order.
  - `+0x48`: a container of three helper updaters (a timed shake, the [field of view](#field-of-view-0x004c48a0) and a [vector smoother](#vector-smoother-0x004c4bb0)).
  - `+0x4c`: the rendered camera.
  - `+0xfc`: the player's car.
  - `+0x300`: a state word.
  - `+0x44`: the config's `mode`.
- The **rendered camera** stores a look-at pose. Deduced from how the update reads and writes it:
  - `+0x24`: the eye position;
  - `+0x30`: the focus (look-at point);
  - `+0x3c`: the up vector.
- Each **config** keeps a parameter table (`+0x18`, 32-byte records) and the slot index of each key: `eye_offset` `+0x44`, `foc_offset` `+0x48`, `lagr_mul` `+0x4c`, `fov_deg` `+0x50`, `near_clip` `+0x54`, `far_clip` `+0x58`, `fov_slope` `+0x5c`, `fov_offset` `+0x60`, `fov_base` `+0x64`, `fov_exp` `+0x68`, `fov_boost_modifier` `+0x6c`, `selectable` `+0x70`, `camera_size` `+0x74`. This is read in the constructor `0x004c1bc0` and confirmed by each use below.

Defaults when a key is missing (read, `0x004c1bc0`):

| Key                      | Default                                             |
| ------------------------ | --------------------------------------------------- |
| `eye_offset`             | `(0, g, 6)`, where `g` is a global not resolved yet |
| `foc_offset`             | `(0, 0, 0)`                                         |
| `lagr_mul`               | x = 6.5, z = 1; y not set                           |
| `fov_deg`                | 90                                                  |
| `near_clip`, `fov_slope` | globals not resolved yet                            |
| `far_clip`               | 5000                                                |
| `fov_offset`             | −10                                                 |
| `fov_base`               | 0.5                                                 |
| `fov_exp`                | 200                                                 |
| `fov_boost_modifier`     | 5                                                   |
| `selectable`             | false                                               |
| `camera_size`            | 2                                                   |
| `mode`                   | added if absent                                     |

Every config on the disc sets these keys, so the defaults only matter for hand-written configs.

## Per-frame update (`0x004c2a50`)

`dt` is the frame time in seconds (read: the shake timer counts down by it). The steps run in this order.

1. **Look back** (deduced). Input action 0x13 is looked up for the car's controller. While it's held and the car's state (`car+0x1a8`) is 2, the updater switches to the config named `FinishedRace`, with a cut. On the disc that config places the eye in front of the car, facing it. When the action is released, it switches back to the player's remembered camera, with a cut, and sets the state word to `0x102`.
2. **Change camera** (read; the action's meaning is deduced). On the press edge of input action 0x3c, the updater steps to the next config in the list, wrapping around, whose `selectable` is set. It switches without a cut and remembers the choice (see [Switching configs](#switching-configs-0x004c13e0)).
3. **Helpers.** The shake and field-of-view helpers are advanced by `dt`.
4. **Ideal pose** (`0x004c3810`, read). This gives three vectors: the ideal eye, the car focus and the target up.
   - If bit `0x100` of the state word is set (normal play: `0x102`, `0x103`), they come from two helper objects through virtual calls (updater `+0x50` slot `0x34`, and `+0x54` slots `0x0c` and `0x18`), and the eye and focus are cached in the updater. **Those helpers aren't read yet.**
   - If the bit is clear (the state is set to 1 by the `FalloutTest` and `DestroyedTest` events), the camera freezes on the last cached values. The focus is the cached focus, the ideal eye is the cached eye plus `eye_offset` in **world** axes (not rotated by the car), and the target up is world up.
5. **Focus offset** (read). Build a basis from the ideal pose:
   - `forward = normalize(carFocus − idealEye)`, or `(0, 0, 1)` if that is zero;
   - `side = normalize(cross(currentUp, forward))`;
   - `viewUp = normalize(cross(forward, side))`.

   Then `focus = carFocus + foc.x·side + foc.y·viewUp + foc.z·forward`. So `foc_offset` is applied in the **view** frame, not the car frame: `y` raises the look-at point and `z` pushes it further along the view direction.

6. **Shake** (read; its source isn't traced). While the timer at `+0x2f0` is positive, an offset from the shake helper is added to the current up vector, which is normalised again, and the timer counts down by `dt`.
7. **Projection** (read). `near_clip` is applied. The frustum's half height is set to `tan(fov / 2)` (`fov` from the field-of-view helper), and its half width keeps the current aspect ratio. So **`fov_deg` is the vertical field of view** (deduced from which extent gets the tangent).
8. **Follow** (read). The rates are `L = lagr_mul · dt`, or `(1, 1, 1)` when the config's `mode` is 1, which makes the camera rigid. With `prev = currentEye − currentFocus` and `ideal = idealEye − focus`:
   - `distance = |prev| + L.z · (|ideal| − |prev|)`;
   - `direction = normalize(n(prev) + L.x · (n(ideal) − n(prev)))`, where `n()` normalises and gives zero for a length near 0;
   - `eye = focus + distance · direction`.

   The direction (x), the up vector (y) and the distance (z) each lag at their own rate. The prototype's per-axis lag in the car frame was a guess.

9. **Ground clearance** (`0x004c2740`, read). The car's state object (`car+0x7c`) holds a plane: the point at `+0x1e8` and the unit normal at `+0x1f4`. The eye is pushed so it stays at least `camera_size` above that plane:
   - `s = n·(eye − p) − camera_size`;
   - `s` is clamped to `[−10, 0]`;
   - `eye −= s·n`.

   The eye then also updates a scene node and the track-geometry visibility, which doesn't affect the camera's motion.

10. **Commit** (read). The eye and focus are stored. The up vector becomes `normalize(currentUp + L.y · (targetUp − currentUp))`, and `far_clip` is applied. Any non-finite vector is replaced by zero before it's stored.

## Field of view (`0x004c48a0`)

Advanced by `dt` each frame (read):

1. `speed = |v|`, where `v` is the car's velocity (`car+0x6c`).
2. `widen = max(0, speed · fov_slope + fov_offset)`.
3. `target = min(baseFov + fov_boost_modifier · B + widen, 120)`.
   - `baseFov` is `fov_deg`, set when the config is switched in.
   - `B` is an unsigned integer in the car's state object (`+0x41c`). Its name and the key `fov_boost_modifier` suggest boost (deduced).
4. `blend = min(fov_base ^ (dt · fov_exp), 1)`, then `fov += blend · (target − fov)`.
   - A **larger** `dt` gives a **smaller** step, so the formula only behaves at the fixed frame rate the game ran at. That rate is an open question.
5. The value used by the projection is `tan(fov · π/180 / 2)`.
   - The constant at `0x005ebe44` is π/180.
   - `0x003af5c8` is a tangent: deduced from its range reduction at π/4 and its polynomial with a reciprocal branch.

When a config is switched in with a cut, `fov` jumps to `baseFov` (read, `0x004c13e0`).

## Vector smoother (`0x004c4bb0`)

Each frame, it moves a stored vector towards a vector from the car's state object (read):

- The source vector is `+0x1f4` (the clearance plane's normal) or `+0x280`, chosen by a mode.
- The fraction is `clamp(dt · 20, 0, 1)` (the rate 20 is the constant at `0x005eca10`).
- The step is a linear interpolation, and a zero vector snaps to the source.

Which output it feeds isn't traced. It's most likely the target up from step 4 (deduced).

## Switching configs (`0x004c13e0`)

Arguments: a name, a cut flag and a remember flag (read).

- With no name, it uses the player's remembered camera: the setting `game_camera_0` for player 0 and `game_camera_1` otherwise.
- It finds the config whose `name` matches. If none matches, it retries with `External` and remember set.
- It makes the matched config current and gives it to the helpers. The field of view's base becomes `fov_deg`, and on a cut the current field of view jumps to it.
- It reads the config's `mode` into the updater.
- With remember set, it stores the name in the player's `game_camera_N` setting.

## Events (`0x004c3df0`)

From the loop's notes, **not reviewed yet**: game events switch to the `FalloutTest`, `ExplosionIminent`, `DestroyedTest`, `FinishedRace` and `ZoneMode` configs, depending on the car's state, and set the state word (`1` to freeze, `0x102` back to normal, `0x103` for zone mode).

## Our implementation

`ChaseCamera` (`packages/engine/src/chase-camera.ts`) implements steps 5 and 7–10, the field of view and the smoother as read. It adds these choices of ours, each a named constant or option there:

- **Ideal pose (assumed):** ideal eye = the car's pose applied to `eye_offset`, car focus = the car's position, and target up = the road normal (or the car's up) through the smoother. These are what the unread helpers most plausibly do.
- **Clearance plane:** the caller passes the point under the car (its position minus the ride height along the road normal) and that normal. A plane through the driving line pushed the camera up to 45 m away when the car left the line.
- **Field-of-view rate:** the blend is evaluated at a reference step of 1/60 s and converted to the actual frame time, so the response doesn't depend on the browser's frame rate.
- **Rates:** each `L` component is capped at 1, which the original doesn't need at a fixed frame rate.
- **`B`:** our boost amount (0–1).

Look back, the shake, the frozen state and the events aren't implemented yet. Changing camera already exists in the prototype (the `camera` action cycles through the `selectable` configs).

## Functions

| Address      | Our name             | What it does                                                             |
| ------------ | -------------------- | ------------------------------------------------------------------------ |
| `0x004c1bc0` | config constructor   | Registers the 13 keys with their defaults, then `mode`                   |
| `0x004c13e0` | switch config        | Finds a config by name, applies it with the cut and remember flags       |
| `0x004c2a50` | per-frame update     | Steps 1–10 above                                                         |
| `0x004c3810` | ideal pose           | Live or frozen ideal eye, car focus and target up                        |
| `0x004c2740` | ground clearance     | Keeps the eye `camera_size` above the car's plane, then updates the node |
| `0x004c48a0` | field-of-view update | Speed and boost widening, blend, tangent                                 |
| `0x004c4bb0` | vector smoother      | Moves a vector at 20 per second towards a car vector                     |
| `0x004c3df0` | game events          | Event-driven config switches (not reviewed)                              |
| `0x003af5c8` | tangent              | Library maths: range reduction and polynomial                            |

## Review notes

What the model's draft got wrong, for calibrating the loop:

- It read the "change camera" input check as a ring buffer of game-flow nodes, and the look-back input as a "distance condition".
- It described the follow step as one blended position. In fact the direction, distance and up lag separately.
- It took the `camera_size` slot for a per-track-segment clearance table.
- It read the branch-free clamps (`max 0`, `min 120`) as truncation to an integer.
- It missed that the "projection polynomial" is a tangent.
- It put `0x005c0752` down as the string `External` (it's `name`).
- It got five constructor defaults wrong.

Its function list, struct offsets and string addresses were mostly right.

## Open questions

1. The live ideal pose: what the helpers behind `+0x50` and `+0x54` compute. Our implementation assumes the car's pose with `eye_offset`.
2. The original frame rate, which the field-of-view blend depends on.
3. What `car+0x7c` is (the plane point and normal, `+0x41c`, `+0x280`): ground contact or the track spline.
4. The meaning of input actions 0x13 and 0x3c and of car state 2. To be confirmed in PCSX2.
5. The shake helper's content and what sets its timer.
6. The three gp-relative globals used as defaults (`eye_offset.y`, `near_clip`, `fov_slope`).
