# Car effects

The cars' engine trails and the player's speed lines. **Read statically (2026-12-09); not confirmed in PCSX2.** Implemented in `apps/web/src/car-effects.ts`; the textures are the texture-only NIFs in `game/fx/`, which the extractor writes as PNG, and the exhaust outlets come from the car models (`packages/extractor/src/engine-trail.ts`, written as `<model>.trail.json`).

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

## Not done

- The track's light coronas (`0x003f2850`, `0x003f21d0`: pairs 1.1 m inside each edge and 0.7 m up, every 20 m of the lane splines, 3 m additive billboards with `corona_texture_1`, up to 90 within 250 m): what enables them isn't found.
- The sun's lens flare (`0x00431660`: 8 screen quads along the line through the screen's centre with `flare0`–`flare4`): it needs a `sun_disc` node, which no PS2 track has.
