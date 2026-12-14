# Screen filter (post effects)

How the original filters each view after drawing it: the glow (bloom) with its colour grade, the burn-in and the trails (persistence). Read statically from the PS2 executable (not yet confirmed in PCSX2). Implemented in `packages/engine/src/post-effects.ts` (`PostEffects`), with the settings parsed by `parsePostSettings` (`packages/formats/src/post-settings.ts`); used by the web app.

**In short:** the view is shrunk to 128 × 128 and then to 64 × 64. The small copy is tinted through a 256-colour palette made from one row of the track's grading texture, "burnt in" (each channel multiplied by itself), darkened, and added back over the view, blown up, as a soft glow. A second 64 × 64 buffer fades towards black each frame and gathers the glow, so bright things leave short trails. The colour grade tints the glow only, not the whole picture. All of it works on the frame buffer's 8-bit colour values.

## The files

- `tracks/tNN/post_settings.xml` holds an `SRPostSettingsProxy` with one `values` element of flat settings (below). Colours are three or four whole numbers, each over 255 (so 255 is 1, and values above 255 go past 1).
- `tracks/tNN/grading.nif` holds only a texture: 256 × 16, RGB. Each row is a 256-entry colour ramp (dark to light, in different tints). The track's resource list names it `track_grading`. All six tracks ship the same texture; they differ in the row they pick. The extractor writes it as `tracks/tNN/grading.png`.

Which effects the tracks use: the grade, the glow and the trails are on everywhere. The blur's strength is 0 on every track, so it never shows (the car's effects can raise it; see below). The sharpening (unsharp mask) is off on every track, and the PS2 drawing code never reads its settings. The pre-capture is used on t02, t03 and t04.

## Settings (`0x0043dac0`)

The proxy's constructor registers each setting with its type and default. The loader `0x00500380` makes the proxy and reads the file into it. Each frame, `0x0043cf10` copies the values into the frame's filter parameters, and `0x0043cb70` clamps them (each group only when its effect is on).

| Setting                                                                            | Type         | Default       | Clamp               | Use                                                                              |
| ---------------------------------------------------------------------------------- | ------------ | ------------- | ------------------- | -------------------------------------------------------------------------------- |
| `grading`                                                                          | flag         | on            |                     | Tint the glow through the palette                                                |
| `brightness`, `contrast`, `midpoint`                                               | colour       | see (1)       | 0–2, 0–4, 0–1 (RGB) | The palette's adjustment                                                         |
| `gradient_row`                                                                     | int          | 0             |                     | The grading texture's row                                                        |
| `gradient_alpha`                                                                   | float        | 0             | 0–1                 | The tint's strength                                                              |
| `track_mask_fade`, `vehicle_mask_fade`                                             | float        | 0             | 0–1                 | Copied, but not read by the PS2 drawing code (the Wii's mask, [below](#the-wii)) |
| `blur`                                                                             | flag         | on            |                     | The blur                                                                         |
| `blur_size`                                                                        | float        | 1             | −16 to 16           | The blur's offset, in screen pixels                                              |
| `blur_alpha`                                                                       | float        | 0             | 0–1                 | The blur's strength                                                              |
| `bloom`                                                                            | flag         | on            |                     | The glow                                                                         |
| `bloom_black_point`                                                                | float        | 0.75          | 0–1                 | The glow's darkening                                                             |
| `bloom_alpha`                                                                      | float        | 0             | 0–1                 | The glow's strength                                                              |
| `bloom_pre_capture_alpha`                                                          | float        | 0.5           | 0–1                 | The pre-capture's strength                                                       |
| `bloom_burn_in`                                                                    | int          | 2             | 0–5                 | How many burn-in passes                                                          |
| `persistence`                                                                      | flag         | on            |                     | The trails                                                                       |
| `persistence_black_point`                                                          | float        | 0.25          | 0–1                 | How much the trails fade each frame                                              |
| `persistence_accumulate`                                                           | float        | 0.25          | 0–1                 | How much of the glow the trails gather                                           |
| `persistence_alpha`                                                                | float        | 0             | 0–1                 | The trails' strength                                                             |
| `unsharp_mask`, `usm_brightness`, `usm_contrast`, `usm_midpoint`                   | flag, floats | on, 0, 1, 0.5 |                     | Not read by the PS2 drawing code                                                 |
| `default`, `random`, `dynamic`, `debug_gradient`, `debug_mask`, `debug_distortion` | flags, int   |               |                     | Not read by the per-frame code                                                   |

(1) The colours' default is a constant set at start-up (zero in the file image); the midpoint's default is half of it. Ours takes it as 1. Every track's file sets all three colours.

A cheat (`cheat_psychedelic`) replaces the row with 21 and the tint's strength with 1.

## Where it runs

`0x004fffd0` draws a view. It clears a 160-byte parameter block, has the player car's effect object fill in the grading texture and its palette rows (`0x004e3870`), copies the settings in (`0x0043cf10`), lets the car's effects add to them (`0x004f84d0`, `0x004e3560`), clamps them (`0x0043cb70`), and registers `0x00500290` as a render callback twice: on render layer −11, where it takes the pre-capture (`0x0050b660`), and on the view's last layer, where it draws the filter (`0x0050a020`).

The filter object (`0x0050bc30`) owns one 256 × 256 buffer split into a **128 × 128 view** (top left), a **128 × 128 sum** (top right) and four **64 × 64** areas below them (the glow and three work areas), plus one **trails** buffer per view (64 wide, 64 high divided among the views). It also builds four fixed GS command lists used below.

## The frame's passes (`0x0050a020`)

The GS blends as (A − B) · C / 128 + D per channel, so an alpha or factor of 128 means 1. Bloom, trails and blur count as off when their strength is under 1/255.

1. **View.** The view's rectangle of the frame buffer is drawn, filtered, into the 128 × 128 view buffer.
2. **Pre-capture** (when its strength is above 0.01). The sum buffer, filled at layer −11 with a filtered copy of the view as it was then, is subtracted from the view buffer, times the strength. So the glow comes mostly from what's drawn after layer −11.
3. **Trails' fade** (trails on). The trails buffer is filled with black blended by `persistence_black_point` (it fades by that fraction). When the trails were off the frame before, it's cleared to black instead. With a black point of 0 and no clear, this pass is skipped.
4. **Glow** (grade or bloom on):
   1. The view buffer is drawn into the 64 × 64 glow buffer, one filtered tap in the middle of each 2 × 2.
   2. **Grade** (grade on). The palette is built (below), and the glow buffer is drawn through it with the PS2's 8-bit-texture trick: one channel of each pixel is read as an index, and the pixel is blended towards the palette's colour by the palette's alpha, which is `gradient_alpha` (the glow's own alpha is kept).
   3. **Burn-in.** With a fixed palette whose entry _i_ is (_i_, _i_, _i_, _i_), the glow's red, green and blue values are each copied into the alpha of a work area. Then, `bloom_burn_in` times, each channel of the glow is multiplied by its work area's alpha (dest × source alpha). Each pass multiplies a channel by its starting value _v_ (0–255) over 128: values under 128 get darker, those over 128 brighter, clamped at 255. Two passes give roughly 4·x³ on 0–1 values.
   4. **Black point.** When `bloom_black_point`, kept under 0.95, is above 0.001, the glow is drawn over itself as source × (1 − black point): a plain darkening, despite its name.
   5. The glow is drawn, filtered, into the sum buffer times `bloom_alpha` (64 → 128).
   6. Trails on: the glow is added to the trails buffer times `persistence_accumulate`.
5. **Trails** (trails on). The trails buffer is drawn, filtered, into the sum buffer times `persistence_alpha`: added when step 4 ran, or in place of it when not.
6. **Sum.** When step 4 or 5 ran, the sum buffer is added, filtered, over the view's rectangle. The factor is 1 − 0.3 × the car's boost effect (see below), so 1 without it.
7. **Blur** (blur on, strength above 0.01; `0x001bb6c0`). The view is drawn over itself moved by `blur_size` pixels across and down, blended by `blur_alpha`.

Before step 1 the frame also draws the car's light rays (`0x0050aed0`, a list of sprites from the car's effect object) and runs one more fixed command list, a small weighted blur from one work area into another (`0x001b6860`), whose part in the result isn't read.

## The palette (`0x0050b2e0`)

The palette has 256 entries, made each frame from up to five rows of the grading texture, each with a weight. For entry _i_, each row's colour _p_ (one channel, 0–255) gives

> w · (c · (min(b, 1) · p + max(b − 1, 0) − m) + m)

with _b_, _c_, _m_ that channel's brightness, contrast and midpoint. The rows' results are summed, kept at 0 or above, capped at 255 and cut to a whole number. The alpha is `gradient_alpha` × 128.

The brightness above 1 and the midpoint (both 0–1) are added to colours on the 0–255 scale, so they barely change the result: in practice the brightness up to 1 scales, and the contrast scales again. That is the original's arithmetic; ours keeps it.

The five rows (`0x004e38f0`, the car's effect update; details below): the first is `gradient_row` (written over by `0x0043cf10`), weight 1, or 1 − the boost effect in the zone. Rows 1 and 2 are weighted by the rise and jump effects. The last two are, in the zone, two random rows from 8 to 15 cross-fading, and otherwise row 9 twice, each weighted by the boost effect. With no effects, only `gradient_row` counts, with weight 1. Rows 8 to 15 of the shipped texture are bright colour ramps (three are full hue wheels), so a boost, and above all the zone, turns the glow's colours into them.

## The car's effects

Read (2026-12-13). The player car's effect object is made by `0x004e32f0` (which also finds the textures `track_grading` and `pyros`) and updated by `0x004e38f0` with the frame's time; `0x004e3560` then adds its effects to the frame's parameters, before the clamp. Only the driver whose view is drawn gets them (the effect object checks it is the human whose view this is).

**The effects** (each kept between 0 and 1 unless said):

| Effect       | Field           | How it moves                                                                                                                                                                                                                                                                                  |
| ------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Level        | `+0x44`         | The car's boost level (`+0x41c`); at 0, 1 while the speed-up's second timer (`+0x528`, 0.2 s from each speed-up, [vehicle-handling.md](vehicle-handling.md#boost)) runs                                                                                                                       |
| Boost aim    | `+0x48`         | At level 0: 0. When the level rises: 0.1, 0.25, 0.5, 1 for levels 1 to 4. A lower level above 0 keeps the aim                                                                                                                                                                                 |
| Boost effect | `+0x4c`         | Eases to the aim: up by 1.8 · dt of the gap, down by 0.3 · dt                                                                                                                                                                                                                                 |
| Rise         | `+0x50`         | 0.7 when the level rises to 1, 1 when it rises to 2–4; falls 4 a second                                                                                                                                                                                                                       |
| Zone flash   | `+0x30`         | 1 on entering the zone, falling 0.8 a second; 1 on leaving it, falling 3 a second (human drivers, outside game mode 1)                                                                                                                                                                        |
| Speed        | `+0x5c`         | Eases to min(2 · speed / top speed, 1) (`+0x15c`, `+0x590`): up 2 · dt of the gap, down 4 · dt                                                                                                                                                                                                |
| Jump         | `+0x60`         | Eases to 0.8 in a guided jump (`car+0x494`), else 0: up 1.2 · dt, down 3 · dt                                                                                                                                                                                                                 |
| Zone rows    | `+0x84`…`+0x90` | Two phases grow 0.62832 and 0.64721 rad a second; each time one passes 2π its row is picked again at random from 8 to 15, never the other's (both start random). Their weights are a/(a + b) and b/(a + b), with a, b = 0.5 − 0.495 · cos(phase), so a row changes when its weight is about 0 |

A per-frame flash (`+0x54`, 1 on a rise, falling 1.5 a second) has no reader in the filter. The tunnel effects (`+0x64`…`+0x6c`, from the track around the car), an impact flash (`+0x4`…`+0x24`) and the light rays (`+0x70`, `+0xbc`…`+0x13c`) are also kept here; they aren't read yet.

**What `0x004e3560` adds** (b the boost effect, r the rise, f the zone flash, s the speed, j the jump):

- tint strength (`gradient_alpha`, only with a grading texture): + r + 0.75 b + 0.6 j;
- brightness: + min(f + 0.3 · a tunnel effect, 1) on each colour (and 1 on the unused fourth);
- contrast: − 0.25 × a colour set at start-up × the tunnel effects (not read further);
- blur offset: + 3 r + 8 b; blur strength: + r + b + max(s − 0.8, 0), kept from 0 to 0.75;
- glow: black point − 0.25 b, strength + 0.45 b, pre-capture + 0.3 b;
- trails: black point − 0.02 b, accumulate + 0.3 b + r, strength + 0.5 b + r;
- the two mask fades, when both are 0, become 0.4 and 0.15 (not read by the PS2's filter; see [the Wii](#the-wii));
- the boost effect and the zone count (`+0x420`) for the filter itself.

**In the filter** (`0x0050a020`), with the boost effect above 0.1: an emblem (the `pyros` texture, from `game/fx`) is blended (plain alpha blend, GS mode 1) into the sum buffer before it's laid over the view, as tall as the view and square on the screen, centred, with a strength of 0.15 · b · min(zones, 5) / 5 · (sin(2 · clock) + 1) / 2 (the clock is the game's time in seconds, `0x005ecbf4`), and only above 0.01. So it appears from the first zone, grows with each zone up to the fifth, and pulses about every 3 s. The sum is then added over the view at 1 − 0.3 b.

`0x004f84d0` adds a warm tint and more glow from another source, not read further.

## The Wii

Read (2026-12-13) from the Wii executable (`sys/main.dol`, PowerPC). The settings and their slots are the same as on the PS2 (the mask fades again default to 0.4 and 0.15 when both are 0), and the Wii ships its own `post_settings.xml` and a 256 × 256 `grading.tga` for each track. The filter and the car's effects are the Wii's own:

- **The grade covers the whole picture, not only the glow.** The palette is applied with an indirect texture read (the screen's colour picks the palette entry) and blended over the view, its strength `gradient_alpha` times a **mask** (`0x80110400`).
- **The mask** (`0x80110908`, each frame the grade is on) is drawn into its own buffer: cleared to a colour set at start-up (deduced white, so full strength), then the road pieces near the car (the track nodes within 500 of the car, collected by the effect update) drawn with a blend of zero and zero, so their pixels become 0; then a quad of strength `track_mask_fade` over it; then the player's car, also as 0; then a quad of strength `vehicle_mask_fade` over everything. With the defaults: the scenery at 1, the road at 0.4 + 0.6 × 0.15 = 0.49, the player's car at 0.15.
- **Brightness, contrast and midpoint** apply to the picture, not the palette (`0x801106c8`, `0x8011004c`): each channel becomes c · (min(b, 1) · x + max(b − 1, 0) − m) + m on 0–1 values, blended in by the same mask. The **palette** (`0x80111bc8`) is the rows drawn one after another: the first as it is, each next blended over it by its weight. The glow isn't tinted; the grade comes last, over the view with the glow and blur.
- **The car's effects** (`0x80166208`, added to the settings by `0x80167220`): the boost effect's aims and easing are the PS2's; the rise starts at 0.4, 0.6, 0.8 or 1 by level and falls 2 a second; the zone flash starts at 0.6 (fading 0.8 a second on entering, 1.5 on leaving), and lifts the brightness by at most 0.3. The rows are the track's (weight 1), then row 1 by the boost effect, row 2 by the rise and row 3 by the jump effect; there are no random rows. They add rise + 0.75 b + 0.6 j to the tint, 4 · rise + 1.5 b to the blur's offset, rise + b + max(speed − 0.8, 0) to its strength (capped at 0.65), −0.25 b to the black point and 0.15 b to the glow; nothing to the trails, and there's no emblem and no lowering of the glow's share. It also drives a heat haze, not read further.

So on the Wii the scenery is graded fully and the road and car only partly. In the zone the boost effect lays the grading texture's row 1 (on t01 a ramp from black through purple and pink to white) over the track's row, and the scenery turns into its colours while the road keeps half of its own: the "only the track" look of Wii footage. The PS2 has neither the mask nor the full-picture grade: its zone recolours only the glow and trails.

## Ours

- Done: the view, the glow with the grade, burn-in and black point, the trails, the sum and the blur, with the original's sizes, order, clamps and arithmetic on 8-bit screen values. The scene is drawn in linear light and turned into screen values (sRGB) for the filter.
- **The palette's index channel is ours: green.** The grade reads one channel as the index through a GS 8-bit read whose exact channel depends on how the GS lays out 8-bit and 32-bit pixels in memory. The pattern of the read matches what PCSX2 identifies as a green-channel read, and the work area it reads holds the view's green in its alpha byte, so green is the likely answer. Confirm in PCSX2.
- The view's shrink takes four filtered taps per texel (ours), not one: at today's screen sizes one tap would flicker.
- **Buffer sizes (ours, by default).** The original's 128 × 128 and 64 × 64 buffers, stretched over a modern screen, look blocky. So ours keeps the share of the view they have on the PS2's 640 × 448 screen: they're as many times bigger as the view is taller than 448 lines, and as wide as the view's shape asks (`postSizes`). Bigger buffers would make the halo narrower across the view, so the glow gets a Gaussian blur that brings its spread back to the original's (about 1/140 of the view's height; `glowBlurSigma`). The sum is laid over the view with a smooth (cubic B-spline) enlargement instead of a plain filtered one. The settings, passes and arithmetic don't change. The `ps2post` flag (`#…&ps2post`) gives the original's sizes.
- The car's effects: the boost, rise, zone flash, speed, jump and zone rows, with what they add and the emblem (`CarScreenEffect` in `packages/game/src/screen-effect.ts`, applied by `PostEffects.setCarEffects`), updated each simulation tick for the player's car. The emblem is mixed into the sum (in screen values) before it's laid over the view.
- **A speed-up pad doesn't flash the screen (ours).** As read, a pad's callback (`0x0045d190`) goes through the speed-up `0x004d8710`, which starts the 0.2 s timer `+0x528`; the effect reads that as level 1, so a 0.7 rise lays grading row 1 (near white) over the palette and raises the tint and trails, a white flash on the screen. The PS2 shows no such flash at a pad, only the speed-up icon (world effect `0x12`), and the cause isn't found (the texture, its row order, the weights, the sum and the constants all check out). So ours doesn't start the timer at a pad; the start boost and a jump's whole turn still do. To check in PCSX2: the effect's rise (`+0x50`) at a pad touch, and a GS dump of that frame.
- Not done: the pre-capture (render layer −11 has no equivalent in ours, so the effects' share of it is dropped), the tunnel and impact effects, the warm tint, the light rays, the extra blur list.
- The blur's offset is measured on the PS2's screen, so ours scales it by the canvas height over 448, as for the [stadium screens](jumbotron.md).
- The graphics options choose the filter: full (our buffer sizes), PS2 (the original's), Wii or off. The `nopost`, `ps2post` and `wiipost` flags in the address (`#…&nopost`) override them, to compare. The scene buffer's multisampling is the options' antialiasing (ours, 4× by default).
- **The Wii filter** (`PostEffects.mode = "wii"`, `CarScreenEffect` with `platform: "wii"`) uses the Wii's settings and grading texture, which the extractor writes to `tracks/tNN/wii/` when the Wii data is present (without them the option falls back to full). The mask, palette, grade and car's effects are the Wii's as read above. Ours: the mask covers the whole road (meshes on `POST_MASK_ROAD_LAYER`, with its end caps), not just the pieces within 500 of the car; its buffer is half the view each way (the Wii's copy size isn't read); the glow, trails and blur are the PS2's passes with the Wii's numbers; the screen's green picks the palette entry, as on the PS2.
