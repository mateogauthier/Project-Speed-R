# Wii textures, car models and the upgrade layer

The Wii version's textures are often larger than the PS2's (car bodies 512² instead of 128²), and its player car models are slightly denser with richer materials. The extractor can swap them in over the PS2 data: the **Wii upgrade layer** ([`wii-upgrade.ts`](../../packages/extractor/src/wii-upgrade.ts)). This page covers how Wii textures are stored, how whole car models are swapped, how single textures are matched to PS2 textures, and when a match is rejected.

## Input

The Wii disc is encrypted, and decrypting it needs the console's key, which this project never embeds. The operator extracts the game files with their own copy of Dolphin (see [disc-layout.md](disc-layout.md#how-to-extract)), and the extractor reads the resulting data archive, `files/wii_wiics.zip` (49 MB; game files under `wii_wiics/`). `pnpm extract` finds it at `extracted/wii-raw/DATA/files/wii_wiics.zip`, or takes `--wii <path>`; `--no-wii` turns the layer off. Without it, everything comes from the PS2 as before.

## Embedded textures (`NiPersistentSrcTextureRendererData`)

All 718 blocks in the Wii NIFs parse with the same layout as `NiPixelData` plus three fields after the pixel count: a second, smaller count ("pad num pixels"; the data uses the first), the face count, and the platform (always 4, Wii). Everything is big-endian. Every texture has `tiling` 2, meaning the pixels are in the Wii GPU's (GX) tiled layouts, each mip level padded to whole tiles:

| `pixelFormat` | Count | GX format | Layout                                                                                    |
| ------------- | ----- | --------- | ----------------------------------------------------------------------------------------- |
| 4 (DXT1)      | 544   | CMPR      | 8×8 tiles of four 4×4 DXT1 blocks (TL, TR, BL, BR); big-endian colours; indices MSB first |
| 3 (PALA, 8b)  | 147   | C8        | 8×4 tiles of indices; RGBA palette in `NiPalette`                                         |
| 2 (PAL, 8b)   | 3     | C8        | as above                                                                                  |
| 1 (RGBA32)    | 21    | RGBA8     | 4×4 tiles of 64 bytes: the 16 alpha/red pairs, then the 16 green/blue pairs               |
| 17            | 3     | ?         | bump maps; not decoded                                                                    |

The CMPR layout is confirmed by the mip offsets: a 256² texture's levels sit at 0, 32768, 40960, … and the 4², 2² and 1² levels take 32 bytes each (one padded tile). Alpha is the full 0–255 range. Decoders: [`gx-texture.ts`](../../packages/formats/src/nif/gx-texture.ts), used by `decodePixelData`.

Wii car materials also have gloss and glow slots that the PS2 lacks; see [Car models](#car-models).

## Loose files

769 image files sit next to the models: 594 TGA, 134 DDS, 41 BMP, mostly UI, effects and track decals. The variants used are all simple ([`image-files.ts`](../../packages/formats/src/image-files.ts)):

- **TGA:** uncompressed, colour-mapped (type 1, 8-bit indices, 24/32-bit palette) or true colour (type 2, 24/32-bit), mostly bottom-up. Many 32-bit files declare zero alpha bits; their alpha is used unless it's all zero.
- **DDS:** standard little-endian DXT1 (not GX-tiled), or uncompressed 24/32-bit with channel masks.
- **BMP:** 8-bit paletted, uncompressed.

## Car models

The player car models (`game/models/vNN_<name>/vNNg<code>p.nif`, the ones `findCarModel` picks) are swapped whole: the Wii NIF is exported instead of the PS2 one, with its own geometry, UVs and textures, so redrawn Wii atlases are used as they were meant to be. The manifest entry then has `sourcePlatform: "wii"` and its `source` points into `wii_wiics.zip`.

- **Geometry:** every visible mesh is a plain big-endian `NiTriStripsData`, which the generic NIF parser already handles. `SRWiiDisplayList` only holds the hidden wreck debris (`GEO_DEBRIS`) and parts of the `a` models, so it isn't needed here. A model is used only if every non-hidden mesh decodes (`visibleGeometryDecodes`).
- **Debris stubs:** the `NiTriStripsData` blocks paired with display lists keep a centre, radius and triangle count, but no vertices and no strips, and omit the trailing "has points" flag. The parser accepts that case.
- **Materials:** a 512² base texture, two decal layers (UV set 1 for the side roundels, UV set 2 for the nose roundel), a **gloss** map on UV set 0 and, on windscreens and tail lights, a **glow** map. The sphere-mapped `NiTextureEffect` is listed on the whole `GEO` node rather than on single parts. The exporter writes the glow map as glTF `emissiveTexture` (factor 1) and the gloss map as `extras.envMap.mask`, which `applyMaterialExtras` uses to limit the reflection to the paint.
- **Names:** the Iodyne's Wii files are named `v22gio*.nif` but sit in `v21_iodyne` (and use V21 textures). When the exact path is missing, the single player model in the same folder is used.

With both discs, 23 of the 25 player models are Wii models. Sweet Tooth (v24) and Chim Chim (v25) have no Wii model and keep the PS2 one, along with its texture upgrades. `manifest.json` counts the outcomes under `upgrades.wii.models`.

## Screen filter files

Each Wii track has its own `post_settings.xml` and a 256 × 256, 24-bit `grading.tga` (rows stored bottom-up). The extractor copies the settings and writes the texture as PNG next to the PS2's, under `tracks/tNN/wii/`, for the web app's Wii screen filter ([executable/post-effects.md](../executable/post-effects.md#the-wii)). Skorost (t06) has none, since the Wii has no such track.

## Texture matching

Texture names are **not** unique across files: a car's `a` and `p` models each embed their own `VnnTbs1`, and on the Wii the two are different atlases. So a PS2 texture is matched by file first:

1. the Wii NIF at the same path, texture with the same base name (extension and case ignored), else
2. a loose Wii file in the same folder named like the texture, or like the PS2 NIF itself (PS2 single-texture NIFs such as `tracks/t01/t01ttrk1_colr.nif` pair with `tracks/t01/t01ttrk1_colr.dds`).

## The layout gate

A same-named Wii texture isn't always the same image laid out the same way. Some car bodies were redrawn as a different atlas, and some track billboards have different content in a different shape. On PS2 geometry, with PS2 UVs, those would be scrambled. A Wii texture replaces the PS2 one only if:

- it has **more pixels** (the Wii road textures, for example, are smaller than the PS2's, because the Wii builds roads differently);
- it has the **same aspect ratio**;
- downscaled to the PS2 size, its luminance **correlates** with the PS2 texture's at **≥ 0.9**, over the pixels the PS2 texture doesn't leave transparent. Correlation ignores brightness and contrast, so the punchier Wii art still matches;
- where the PS2 texture uses transparency, the mean alpha difference is at most 24.

Over the whole disc, same-layout pairs score 0.9–1.0 and redrawn ones score near 0, with little in between; the lowest accepted pairs (0.90–0.92: crowd sheets, wheels, decals, tunnel walls) were checked visually. If the PS2 texture is opaque, the Wii alpha is forced opaque, because some Wii textures carry masks for the Wii's extra material passes in their alpha channel.

## Results

With both discs, the 23 Wii car models come in whole, and 99 textures on the remaining PS2 models (the `a` car models, Sweet Tooth, Chim Chim and the track scenery) are upgraded. The others keep their PS2 version: no Wii counterpart (Skorost has none at all), not larger, or a different layout. `manifest.json` records the totals under `upgrades.wii.textures` and the count per model in `stats.wiiTextures`.

## Open items

- `SRWiiDisplayList` (debris and `a` model parts), and Wii models for the `a` cars and the track props.
- Format 17 (bump maps).
- Track textures with no counterpart in the same Wii NIF may exist elsewhere on the Wii disc under the same name; a wider search would need the same layout gate.
