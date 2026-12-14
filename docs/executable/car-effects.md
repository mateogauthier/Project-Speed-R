# Car effects

The cars' engine trails, the player's speed lines, the sparks, the tyre trails, the wreck's explosion and the shadows. **Read statically (engine trail and speed lines 2026-12-09, the rest 2026-12-11); not confirmed in PCSX2.** Implemented in `apps/web/src/car-effects.ts`, `sparks.ts`, `tyre-trails.ts`, `explosion.ts` and `sun-shadows.ts`, on the rules in `packages/game/src/handling/sparks.ts`, `tyre-trails.ts` and `explosions.ts` and the particles in `packages/engine/src/particles.ts`. The textures are the texture-only NIFs in `game/fx/`, which the extractor writes as PNG; the exhaust outlets and the wheel locators come from the car models (`packages/extractor/src/engine-trail.ts`, written as `<model>.trail.json` and `<model>.wheels.json`).

The world's effects belong to one manager (`sr_world_effects`, loaded by `0x004f7d00`): sparks (its `+4`, `0x00456e80`), debris (`+8`), the tyre-trail textures (`+0x24`), the water splash (`+0x28`) and the explosion (`+0x2c`, `0x004cfd20`).

## Engine trail

Built for every car by the vehicle loader (`0x004bed10` → `0x004c9fb0`), updated each frame by `0x004c5bf0`.

- **Outlets.** The model's `ENGINETRAIL_LOCATORS` node (`ENGINE_LOCATORS` on Racer X) has one child per outlet (`OUTLET_1`, …), each with locator nodes in a ring (the Mach 6: one outlet of 8 points, radius about 0.09, centred 0.53 up and 2.37 behind). The Wii player models leave the locators out, so the extractor reads them from the PS2 model. Models have 1 to 6 outlets.
- **When.** While the engine runs, within 180 m of a camera that sees the car. No boost condition: a boost only shows through the speed.
- **Intensity** I = forward speed / 50 m/s, capped at 1. **Colour** by health h = 2 · health / maximum (capped at 1): from red (1, 0.2, 0.2) at none to pale blue (0.531, 0.737, 1) at half or more.
- **Tube** (per outlet): 8 rings of the outlet's points, joined round the loop. Ring k moves back by s_k = (1.5 · L / 8) · k, bending from straight back (−forward) towards against the motion (−velocity) by the weight (k/8)⁴, with L = 2.5 · I of the previous frame. Rings after the first are pushed out from the centre by 0.1 · random + 0.05 · a ripple travelling 60 steps a second. Texture `enginetrail_texture_0` repeated once per ring, the health colour, alpha (1 − smoothstep((k + 1)/8)) · I, additive (source alpha, one), no depth write.
- **Shot diamonds** (per outlet): a quad 3r wide (r the ring's radius) from the outlet backwards, 2.5 · I + 0.25 · random long each frame, turned about its length to face the camera; `enginetrail_shot_diamonds_texture_0` (bright end at the outlet), the health colour times I · (0.85 to 1.15) each frame, additive (one, one).
- **Corona** (per outlet): a square 2 · (1.75r + 0.1) wide just behind the outlet, facing along the car; `corona_texture_0`, additive.

- **Length scale** S: 2.5, but for the player's car, with a the camera's distance behind the first outlet along the car and b its distance off that line, S = 2.5 · min(1, √((1 − a)² + (1 − b)²) / 7.5), kept between 0.5 and 2.5 (about 1.7 with the camera 6 m behind and 2 m off), so the near chase camera sees a shorter trail.

Ours: the engine counts as always running, and there's no camera distance cut. Also ours, from gameplay video (the original's boost flame isn't read; candidates are the car objects at `+0x1b4`, `0x004eae10`, and `+0x1b8` to `+0x1c0`): without a boost the trail is a fifth as long and the diamonds are hidden.

## Speed lines

Built by `0x00458300`, updated by `0x00457010`. One per racer, shown only for the car the screen follows.

- **Mesh**: a spindle 60 m long and 40 m across at its middle (a grid of 41 × 13 vertices, radius 20 · w with w from 1 at the middle to 0 at the tips), centred on the car with its axis along the velocity. Vertex alpha 0.25 · w.
- **Texture** `speedlines_0`, repeated 4 times along; its V offset moves by 4 · speed · dt / 60 each frame and its U offset is random each frame. Additive (source alpha, one), no depth write, two-sided.
- **When**: a boost level above 0 (or an unidentified car flag) at a speed of 40 or more, not wrecked. On or off, no fade.

## Sparks

Two sources, both read by `0x004e1350` at the start of each car's tick (before the handling's own, so on the last tick's wheel flags and the last physics step's contacts), and both handed to the world's sparks (`0x00455170`):

- **Body contacts.** Each contact of the car's shapes: when fewer than two wheels are on the ground, or the car moves into the surface (velocity · normal) faster than 5. The sparks start at the contact point moved on by one tick of the velocity's part along the surface, are thrown along that part, at full strength. A human's car hitting faster than 6.5 also rumbles the pad.
- **Wheels in the grind strip.** Each wheel in the strip ([road-edges.md](road-edges.md)) that's on the ground with a hit within 1000: from the point under the wheel (its downforce point moved down its ray's length, in the body's frame), thrown along the car's velocity, with strength speed / `max_speed` (at most 1).

The sparks themselves: only within 200 of the camera; 36 · strength of them (whole numbers) from a pool of 350; direction the given velocity plus 2.5 up, normalised; speed 0.6 of the velocity's length, varied by 0.4 of it; spread 0.0157 rad. Emitter radius 0.05, size 0.04 (± 0.028), life 0.25 (± 0.25). Over their life they grow in and fade out over 0.15 s, fall (gravity 2 along the world's down, the opposite of the smoke's axis), and turn from white (1, 1, 1, 1) to orange (1, 0.7, 0, 0.8) at 0.6 of it and to transparent orange at the end. Drawn as one thin triangle each along the motion, alpha-blended, untextured.

Ours: the streak's length (0.02 s of travel) and the rumble.

## Tyre trails

A per-car object (`+0x1b4`, `0x004eae10`), set up from the model's `WHEEL_LOCATORS` (`0x004e9910`: `front_left`, `front_right`, `back_left`, `back_right`, the order of the table at `0x00577f30`) and the world's `tyre_trail_textures` (`0x004e9e80`); updated by `0x004e89b0`, whose points `0x004e92f0` writes. The cheat `cheat_monsta_trucks` turns them off.

- **Points.** 8, the newest first; a new one every 0.01 s. Each holds the car's model frame, a texture U, a texture row and one flag per wheel. U grows by 0.3 · the distance moved · clamp(1 − 2 · speed / `max_speed`, 0.6, 1); once the newest U passes 1, every point's U drops by its whole part.
- **Row** (the picture has three, from the top: water, flames, grey dust): water when a wheel is in water; flames with a boost level 1 to 3, the zone (level 4), any speed-up running (`+0x4e4`) or a hyperspin (`+0x4a1`); dust otherwise.
- **Flag** for a wheel: it's on the ground and the car slides (outside the zone), boosts (levels 1 to 4) or has a speed-up running; otherwise only when that wheel is in water.
- **Ribbon** per wheel, through the points: with the age share f = k / (n − 1) for the rear wheels and k / (n − 1 − 0.3 n) for the front ones (point k of n), the bottom edge is the locator in the point's frame and the top edge the locator moved by (±0.35 · f, rise · f, 0) in it (− for the left wheels, rise 2 at the front and 3 at the rear). Alpha 1 − f (kept in [0, 1]) where the point's flag is set, else 0. V is 0.34 · row at the top and 0.3333 · (row + 1) at the bottom; U is the point's. Alpha-blended with an alpha test and no depth write.
- Wheels in water also ask for the world's splash.

Ours: no water (we have no water flags per wheel), and at most one new point a frame.

## The explosion

**When.** Every wreck (driver state 0, whatever its cause, `0x004b9630` case 0; a destroyed driver reaches it from state 4's countdown through `0x004b8db0`) shows the model's `GEO_DEATH` and hides `GEO` and `GEO_REFLECTION`, starts the wreck countdown, rumbles a human's pad, and takes the world's one explosion (`0x004f78e0`, a pool of one) to set it off (`0x004ca2a0`). It goes off only if its ribbon and theme particles are all gone and 1.5 s have passed since the last, so a second car wrecked meanwhile doesn't explode. The respawn (`0x004bdd00`) gives it back and the car its model.

**Going off** (the table at `0x005ea2c0`: update `0x004cda10`, explode `0x004ca2a0`, reset `0x004ce0b0`):

- the sound `Game/Explosion_001` at the car;
- the **flash**: `explosion_flash_0` on a camera-facing quad of half-size 10 (`0x004cb680`), at the car, scaled 2.5; over 0.45 s its colour and scale fade to nothing (1 − t / 0.45), then it's hidden;
- the **cartoon smoke** (`explosion_cartoon_smoke`; `0x004ca830` with 400 particles): four bursts of a fifth each (80) along random directions of the upper half (x and z from −1 to 1, y from 0 to 1), each twice as fast (speed and its variation), in a cone of π/2 · 0.025, a size and its variation 0.6 times the emitter's; then two fifths (160) with the emitter's own settings. The emitter: radius 0.5, speed 40 (± 180), spread π/2 · 0.8, size 0.35 (± 2), life 1 (± 0.9). Over their life the particles turn from orange (1, 0.536, 0, 0.7) to grey (0.75, 0.75, 0.66, 0.7) at a quarter and to nothing at the end, grow in over 0.01 s and fade out over 0.1 s, rise (gravity 2.5 along the effects' up axis), spin (0.5 ± 0.4) and slow under a drag the explosion sets to 10 (2 otherwise). Alpha-blended;
- 150 **ribbons** (`explosion_ribbons`; emitter radius 0.1, speed 70 ± 180, size 0.25);
- the **debris** (`0x003f64d0`, as the obstacles' hull pieces, [track-loading.md](track-loading.md#obstacles)): direction and speed from (vx, |3 vy|, vz), or (0, 3, 0) for a car at rest, at least 30; `GEO_DEBRIS` four times with spread 0.6 and `GEO_HULL_PIECES` once with spread 1, each piece living 1.25 s;
- for a human, a camera effect (`0x004c3800` with 0.2 and 0.5), and the camera's own wreck states (`DestroyedTest`, `ExplosionIminent`, [camera.md](camera.md)).

**The low-health smoke** (read 2026-12-13). The explosion's update (`0x004cda10`) also throws its cartoon smoke from the car that holds it, 120 particles a second (dt · 120, on frames where a random draw is above 0.25), when the driver is in state 4 (out of health), or its bars' low-health flag (`+0x61`) is set outside state 0, or a replay plays back a frame recorded as low health (the replay recorder `0x004ba7d0` stores state 4 for a racing driver with low health; its player `0x003c07c0`). But a driver takes the explosion only on its wreck (state 0, `0x004b9630`) and gives it back on the respawn (`0x004bdd00`, through `0x004f7860`), and state 0 is the one state the test leaves out, so in a race the stream is never reached. No other reader of the low-health flag draws anything: the HUD's (`0x0042b540`) pulses the health curve and the low-health glyph ([../formats/menudefs.md](../formats/menudefs.md)), and the engine trail turns red as the health drops ([Engine trail](#engine-trail)).

Ours: the ribbons' life, colours and spread and the plain burst's direction (straight up) aren't read; the flash is alpha-blended; the hull pieces fall under 9.81 without turning. Not done: the theme particles (`explosion_theme_money`, `level_explosion_theme_default`), the camera effects and the rumble. The PS2 models have `GEO_DEATH` and `GEO_HULL_PIECES` but no `GEO_DEBRIS`; the Wii models' `GEO_DEBRIS` is in their undecoded display lists.

## The zone

Read (2026-12-13; the flash quads' node type and the particles' depth settings deduced). Each driver has a zone effect (`+0x1c0`, `vehicle_zone_effects`, built by `0x004ef4e0`), shown only while the car is in the zone (boost level 4; `0x004ed420` shows it on entering and hides it, particles and all, on leaving), and only in that driver's own view (`0x004fe310` → `0x004edce0`, in game modes other than 1).

- **The particle system** (`0x004eed90`): up to 1000 particles, textured with `camera_flash` (`game/fx`), blended additively (source alpha, one), with a depth property that doesn't write.
- **Eight emitters** (`zone_emitter`, `0x004eeb60`; sphere emitters, deduced from the constructor's layout): radius 0.5, no speed, size 7.5 with a variation of 3.5, life 1.45 s (`0x005ec1c8`) with a variation of 0.5, starting colour transparent black. Each throws 120 · dt particles a tick (one, 3 times in 10, when that rounds to 0).
- **Modifiers** (`0x004ee850`): age and death, position, bounds, grow 0.5 s and fade 0.25 s, and a colour over each particle's life of 10 linear keys: at 0.1 orange (1, 0.508, 0.041) transparent, then dim grey (0.1, alpha 0.1) between flashes of lilac (0.465, 0.465, 0.571; alpha 1) at 0.3, magenta (0.991, 0.167, 0.936; 0.85) at 0.5 and green (0.550, 0.963, 0.479; 0.8) at 0.7, dark blue (0, 0, 0.198; 0.5) at 0.8, sky blue (0, 0.642, 1; 1) at 0.9, and orange transparent again at 1.
- **Eight flash quads** (`0x004ee6d0`, `0x004ee3b0`, `0x004ee4b0`, `0x004edd40`): squares 20 across, `camera_flash`, additive, white (emissive 1, 1, 1), one per emitter.

**Placing them** each update (`0x004ed420`), at game time t: the track point 95 m ahead of the car along the track (`0x00464bb0`; one per branch), its driving frame (`0x004693d0`: across = the track's left, up, along = forward) and R = 3 × the road's wider half width there (`0x004650f0`, the larger of `0x00464f90`'s two). Emitter k of 0 to 6 has the angle a = 3t · rate_k + 15k (radians), with rate_k from `0x005c2af0` (1.0, 1.1, 1.5, 0.9, 1.3, 0.78, 1.2), and sits on an ellipse of R · across_k by R · up_k (`0x005c2b10`: 1.0, 1.0, 1.25, 1.5, 1.3, 1.4, 3.6; `0x005c2b30`: 0.7, 0.85, 0.75, 0.9, 0.8, 0.95, 3.3): at (cos a, sin a) for even k and (−sin a, −cos a) for odd k, so they turn both ways. Its flash sits there, scaled by j / 2 with j a new random 0 to 3 each tick; the emitter itself sits j further along all three axes. The eighth emitter (its flash scaled to 0) is turned into a big one for each update: radius 15, size 15 with a variation of 10, throwing twice as many; one draw r from −1 to 1 places it at the angle π · r on a circle of 1.5 R, r · 50 along the track. The tables' eighth values go unused.

The particles don't move, so a car in the zone drives into a cloud of them that keeps being thrown 95 m ahead, round and over the road, changing colour.

The zone also changes the screen filter: the track's colour grade gives way to two random rows of the grading texture, with more tint, glow, trails and blur, a flash on entering and leaving, and an emblem that grows with each zone ([post-effects.md](post-effects.md#the-cars-effects)).

In the port: `packages/game/src/zone-effect.ts` (the placing, the counts, the settings) and `apps/web/src/zone-effect.ts` (drawn for the player's car). Ours: one track point ahead, not one per branch; the flashes face the camera (their node is deduced to be a billboard); the particles test against the depth buffer, so the car hides them.

## Shadows

The cars' shadows on the road (`0x0044df40`, drawn by the screen's render step `0x0044ff90` → `0x0044f900`; laid on the road by `0x003f8c50` → `0x003f8ed0`, whose warning is "ShadowTrackSegment"). The level sets them up (`0x004fec60`) only with fewer than two screens: one shadow per screen (`0x00451130` with no light, so the track-space kind; set-up `0x0044eb00`).

- **The texture**: 256 × 256 (`0x00451730`), cleared white each frame. It covers a window of road 100 m long (the set-up's `+0x14`) whose centre lies 0.45 of that (45 m) ahead of the car the screen follows (`0x003f8c50`, gp − 0x7b2c), and across the road from one edge to the other.
- **The cars** (all of them, `0x0044df40`): each drawn alone, black (the material's emissive colour set to 0) at alpha 0.25 (the shadow material, `0x0044f1f0`), blended with source alpha, by an orthographic camera looking down the road's up from 5 bounding radii above the car (near plane 0.05, far 6 radii), placed so the car lands at its distance along the window and its offset across the road. A car with a bounding radius below 0.1, an offset across beyond ±50 or a road half-width beyond ±50 is skipped with a warning. The cameras use 0.9 of the window (`0x005ebed8`) and the viewport leaves a 4-pixel border.
- **Per car**, a fade (0 to 1, 3 a second) keeps a car's shadow drawn for a third of a second after a condition on its place in its piece (`0x00464ce0`, not read) turns it off.
- **The road**: the segments under the window (the followed car's, and the next or previous one where the window runs past its ends) take the texture, mapped by distance along the track and position across it.

Ours (`apps/web/src/sun-shadows.ts`) is a different effect, chosen over a copy of the original's (whose coarse texture, 2.5 pixels per metre along the road, looked poor in ours) and over a blob: three.js shadow maps from a sun of our own, about 45° up (direction (0.6, 1, 0.45)), that gives no light, so the scene's lighting is unchanged. Only the cars cast. Since most of the track is unlit (pre-lit), it receives through shadow-only copies of its meshes (`ShadowMaterial`, darkening by 0.55) drawn over it, shown only within reach of the shadow map's box: 60 m across, 2048² pixels, following the player's car. The cars don't receive (no shadow acne).

## Not done

- The track's light coronas (`0x003f2850`, `0x003f21d0`: pairs 1.1 m inside each edge and 0.7 m up, every 20 m of the lane splines, 3 m additive billboards with `corona_texture_1`, up to 90 within 250 m): what enables them isn't found.
- The sun's lens flare (`0x00431660`: 8 screen quads along the line through the screen's centre with `flare0`–`flare4`): it needs a `sun_disc` node, which no PS2 track has.
- The water splash (`0x004f17d0`, from wheels in water and the tyre trails): we have no water flags.
