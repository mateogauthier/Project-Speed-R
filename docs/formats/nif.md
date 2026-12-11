# NIF (Gamebryo 20.3.0.9)

The game's models, textures and track pieces use Gamebryo's NIF format, version 20.3.0.9 (user version 0). The exporter strings in the files say Gamebryo 2.3 with the Maya exporter plugin 7.3. The community reference for the general format is niftools' `nif.xml`. This page records what differs from it, and what is specific to this game.

Parser: [`packages/formats/src/nif/`](../../packages/formats/src/nif/).

## Header

- The version, endianness byte, user version and block count are **always little-endian**. Every field after the block count follows the file's endianness (PS2 little-endian, Wii big-endian).
- Block sizes are stored, so blocks without a parser can be skipped safely. The parser checks that every block it does decode consumes **exactly** its recorded size, so a field-layout mistake is always reported, never silent.
- The footer is `u32 count` followed by that many root block references.

Validation status: **all 92,933 blocks in the 892 PS2 NIF/TRK files** either parse exactly or have no parser yet (morphs, particles, lights and the game's `SR*` blocks). The animation blocks below parse exactly in all 34 animated files.

## PS2 differences from nif.xml

### Texture slots (`TexDesc`)

PS2 files store two extra 16-bit fields after `Flags` in **every** texture slot (`NiTexturingProperty` and shader maps):

| Field                 | Type | Typical value                                        |
| --------------------- | ---- | ---------------------------------------------------- |
| Source                | ref  |                                                      |
| Flags                 | u16  | `0x3400` (bits 0–7 UV set, 8–11 filter, 12–15 clamp) |
| **PS2 L**             | i16  | `0`                                                  |
| **PS2 K**             | i16  | `-95` (nif.xml default `-75`)                        |
| Has Texture Transform | bool |                                                      |

nif.xml lists `PS2 L`/`PS2 K` only up to version 10.4.0.1. The Wii files don't have them. The parser takes a `platform` option (`"ps2"` or `"generic"`) and auto-detects when it is omitted.

### Textures (`NiPixelData` + `NiPalette`)

All 1,202 PS2 textures are embedded. None are external files.

| `pixelFormat`         | Meaning                              | Count |
| --------------------- | ------------------------------------ | ----- |
| `0x00003`             | PALA, linear layout, generic palette | 509   |
| `0x10003`             | PALA, **PS2-native**                 | 662   |
| `0x10002`             | PAL, PS2-native                      | 17    |
| `0x00001` / `0x00000` | RGBA32 / RGB24                       | 8 / 6 |

Bit `0x10000` marks PS2-native data. Two things differ from generic textures, and a third applies to every texture in a PS2 file:

1. **Pixels are swizzled** in the GS memory layout:
   - 8-bit indices use the standard PSMT8 unswizzle.
   - 4-bit indices: unpack the nibbles linearly (low nibble first), _then_ apply the PSMT8 unswizzle. The usual PSMT4 algorithm gives garbage here. This was verified visually on UI text.
2. **256-colour palettes use CSM1 ordering**: in each block of 32 entries, entries 8–15 and 16–23 are swapped.
3. **Alpha uses the PS2 range** (`0x80` = opaque), so it's rescaled ×2 and clamped. This holds for **unflagged textures too**: in the PS2 data, none of the 509 unflagged palettes or 8 RGBA textures has an alpha above `0x80` (473 top out at exactly `0x80`). Decoding them as 0..255 made opaque car bodies render half-transparent. Pass `alphaRange: "ps2"` to `decodePixelData` for PS2 files; the extractor does this from the file's platform.

Unflagged textures are linear, with 4-bit indices packed low nibble first and 16-entry palettes.

### Blending (`NiAlphaProperty`)

Flags: bit 0 enables blending, bits 1–4 and 5–8 hold the source and destination factors (0 = ONE, 6 = SRC_ALPHA, 7 = INV_SRC_ALPHA), bit 9 enables the alpha test. Most blended materials use SRC_ALPHA / INV_SRC_ALPHA. **Additive** blending (destination ONE) is used for glows, coronas, light trails and screens in the track environments: over 400 meshes in Grand Prix alone. glTF can't express it, so the exporter writes `extras: { blend: "additive" }` on those materials, and the apps apply it with `applyMaterialExtras` from the engine package. A few properties combine destination ONE with blending disabled; those are exported opaque.

### Decals (`NiTexturingProperty`)

Every PS2 car body has one decal slot: its number roundel (`VnnTbdc*`), blended over the base texture by the decal's alpha. The decal reads **UV set 1** (`TexDesc` flags bits 0–7), which `NiPS2GeometryStreamer` stores as the second UV set. Boom Boom's wheels carry a second decal texture the same way. On the meshes that shouldn't show a decal, UV set 1 collapses to a single point in a transparent corner of the texture (`carbody` next to `carbody_ref`). A few hull pieces name UV set 0.

glTF has one base colour texture per material, so the exporter writes each decal as a **second primitive** over the same vertices and indices, with the decal as its base colour texture (`texCoord` 1), `alphaMode: BLEND` and `extras: { layer: "decal" }`. Any glTF viewer shows it; the engine adds a depth offset so the decal never loses the depth test to the surface below.

### Environment maps (`NiTextureEffect`)

Each car file has one `NiTextureEffect` (under a `LIGHT_ENV` node): texture type 2 (environment map), coordinate generation 2 (**sphere map**), clamped, with no affected-node list. As in Gamebryo generally, it applies to the subtrees of the nodes whose **`effects` list** names it: on every car that's `carbody_ref` and the windscreen, not the rest of the body. A few track models (in t02, t03, t04 and t06) use the same mechanism on a layer each. The texture (`VnnTrf1`, 64×64) is mostly black with light horizon bands, so it reads as an **additive** reflection; the exact PS2 combine isn't confirmed. The cars' `NiSpecularProperty` is off (flags 0), so there are no specular highlights to reproduce.

Layout after the `NiAVObject` fields (20.3.0.9, 164 bytes on the cars): `u8 switchState`, `ref[] affectedNodes`, `f32[9] modelProjection`, `f32[3] modelTranslation`, `u32 filtering`, `u32 clamping`, `u32 textureType`, `u32 coordGen`, `ref source`, `u8 enablePlane`, `f32[4] plane`.

The exporter writes `extras: { envMap: { index, mapping: "sphere", blend: "additive" } }` on the materials in the effect's scope (decal passes included, so the reflection covers the roundel too), and `applyMaterialExtras` adds the reflection in the shader with classic `GL_SPHERE_MAP` coordinates.

### Geometry (`NiPS2GeometryStreamer`)

In PS2 files, `NiTriStripsData`/`NiTriShapeData` keep only vertex and triangle **counts**. Car models also keep generic positions and normals, but no UVs. The real vertex data is in one `NiPS2GeometryStreamer` block per file, laid out for upload to the PS2 vector unit. Decoder: [`ps2-geometry.ts`](../../packages/formats/src/nif/ps2-geometry.ts).

Validated on all 140 streamer blocks (16,644 entries): every block is consumed exactly. Triangle counts match the referenced `NiTriStripsData` in every case. Car positions match their generic vertices exactly, and the normals match the generic normals.

```
u32 entryCount
entry × entryCount:
  ref  data          // NiTriStripsData / NiTriShapeData this geometry belongs to
  u8   flags         // bit 0 UV, bit 1 normals, bit 2 colours (positions always present)
  u16  vertexCount   // vertices in GS strip order (shared vertices repeated)
  u8   ?  u8 ?       // always 0 so far
  u8   uvSetCount    // 1 or 2
  u8   ?             // 0x00 or 0x80
  u8   ?             // non-zero, small; possibly a VU batch count
  u8   ?  u8 ?       // always 0 so far
  arrays, each padded to a multiple of 128 bytes:
    positions  vertexCount × { f32 x, y, z; u32 w }   // w bit 15 = ADC (vertex doesn't draw)
    uv         uvSetCount × vertexCount × { i16 u, v }  // fixed point, 4096 = 1.0   (flag bit 0)
    normals    vertexCount × { i8 x, y, z; u8 ? }       // ÷127; 4th byte meaning unknown (bit 1)
    colours    vertexCount × { u8 r, g, b, a }          // plain 0–255 range                (bit 2)
```

**Triangles** come from the GS strip-kick rule:

- Every vertex without the ADC bit draws a triangle with the two vertices before it.
- Two ADC vertices in a row start a new strip.
- Winding alternates within a strip: even positions keep (i−2, i−1, i), odd positions swap the first two. This agrees with the stored normals for 99.8% of triangles.
- Triangle-list blocks (`NiTriShapeData`) use the same rule with ADC, ADC, draw triplets.

**Axes:** the assets come from Maya and are already **Y-up**, right-handed. Cars are long along Z. No axis conversion is needed for glTF.

**Node rotations** (`NiAVObject`, 9 floats): stored row by row for column vectors, so glTF's column-major matrix is the **transpose** of the file order. Read from the executable: the loader (`0x0027cae0`) puts file values 0, 3 and 6 in the first of three 16-byte axis vectors (1, 4, 7 in the second; 2, 5, 8 in the third), and the world update (`0x0027c310`) turns a child's translation by axis0·x + axis1·y + axis2·z, then scales it and adds the parent's translation. Writing the file order unchanged turns every rotated node the opposite way. On Aurora that put all of `Layer_0` (a quarter turn) half a turn off: the stadium, terrain and buildings sat off the road, and the crowd (under `cameraflash`, a quarter turn the other way) landed 315 m from the stands. With the transpose, the road runs through the stadium and the crowd ring's centre lands on the stands' centre.

## Animation

34 of the PS2 NIFs are animated: the obstacle (`t99gobs1`, three glow planes that move and loop each second), each track's scenery file (`tNNg*.nif`: scrolling and turning textures on screens, banners and lights, a few moving nodes), the countdown (`321go`), the menus' camera paths and the tracks' camera rigs (`*cam.nif`). Parsers: [`animation.ts`](../../packages/formats/src/nif/animation.ts); tracks and evaluation: [`animation-tracks.ts`](../../packages/formats/src/nif/animation-tracks.ts).

The blocks follow nif.xml for 20.3.0.9: `NiTransformController`, `NiVisController`, `NiTextureTransformController` and `NiFloatExtraDataController` (each with its interpolator), `NiTransform`/`NiBool`/`NiFloatInterpolator`, and `NiTransformData`/`NiBoolData`/`NiFloatData`. Not parsed: `NiGeomMorpherController` (two blocks).

| Block count                    | PS2 |
| ------------------------------ | --- |
| `NiTransformController`        | 540 |
| `NiVisController`              | 100 |
| `NiTextureTransformController` | 38  |
| `NiFloatExtraDataController`   | 154 |

What the data uses, checked on all 34 files:

- **Keys:** Euler rotations (three float groups), quadratic translations, scales and floats, constant booleans, and a few linear quaternion groups. No TBC keys.
- **Quaternions** are stored w, x, y, z, as ordinary rotations: the first key matches the node's rest rotation on 505 of 505 groups.
- **Euler keys** turn about X, then Y, then Z (Rz · Ry · Rx for column vectors; three.js order `ZYX`), angles positive: the first keys match the rest rotation on 455 of 481 groups.
- **Quadratic tangents:** the two stored values are the key's in-tangent, then its out-tangent, each already scaled to its interval (nif.xml calls them "forward" and "backward"). A Hermite segment uses the earlier key's out-tangent and the later key's in-tangent; with that, 1249 of 1286 keys meet their neighbours smoothly.
- **Timing:** time · frequency + phase, then looped, bounced or clamped over start..stop by the flags' cycle (bits 1–2: 0 loop, 1 reverse, 2 clamp). Most controllers loop with frequency 1 and phase 0. 76 visibility controllers have start = stop = 0, a constant value; 16 of them show nodes the file stores hidden.
- **Interpolator pose:** a part with no keys takes the interpolator's own value, unless it's −FLT_MAX (unset), in which case the node keeps its rest value.
- **Texture transforms:** only the 32 animated texturing properties store a transform, all with the "Maya" method and centre (0.5, 0.5). The controllers change the base slot (0) and the glow slot (4): translate U, translate V and rotate (no scaling). The UV matrix is C · R · C⁻¹ · T · S, as niftools describes the Maya method. The rotation's direction is read from nowhere yet: compare a turning texture with PCSX2.

The extractor writes each animated node's tracks to `extras.animations` (geometry also gets its texturing property's UV tracks, with the slots' rest transforms in `extras.textureTransforms`), and keeps hidden nodes that a visibility track shows, marked `extras.hidden`. The engine's `NifAnimator` plays them on one scene time; the game runs it on the race's time (slowed with the slow motion, stopped while paused), the viewer on the page's. The camera files have no geometry, so their paths aren't exported yet.

## Wii differences

- **Textures** (`NiPersistentSrcTextureRendererData`): decoded. The layout has three extra fields after the pixel count, and the pixels use the GX tiled formats. Many other textures are loose `.dds`/`.tga`/`.bmp` files. See [wii-textures.md](wii-textures.md).
- `NiTriStripsData` uses the generic layout (big-endian). Meshes whose geometry is in `SRWiiDisplayList` leave a stub with no vertices and no strips, which also omits the trailing "has points" flag.
- `SRWiiDisplayList` (GX display lists) holds the rest of the geometry: car wreck debris, parts of the `a` car models, much of the track scenery. Not decoded yet. The player car models don't need it; see [wii-textures.md](wii-textures.md#car-models).
