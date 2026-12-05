# NIF (Gamebryo 20.3.0.9)

The game's models, textures and track pieces use Gamebryo's NIF format, version 20.3.0.9 (user version 0). The exporter strings in the files say Gamebryo 2.3 with the Maya exporter plugin 7.3. The community reference for the general format is niftools' `nif.xml`. This page records what differs from it, and what is specific to this game.

Parser: [`packages/formats/src/nif/`](../../packages/formats/src/nif/).

## Header

- The version, endianness byte, user version and block count are **always little-endian**. Every field after the block count follows the file's endianness (PS2 little-endian, Wii big-endian).
- Block sizes are stored, so blocks without a parser can be skipped safely. The parser checks that every block it does decode consumes **exactly** its recorded size, so a field-layout mistake is always reported, never silent.
- The footer is `u32 count` followed by that many root block references.

Validation status: **all 92,933 blocks in the 892 PS2 NIF/TRK files** either parse exactly or have no parser yet (animation, particles, lights, the game's `SR*` blocks, `NiPS2GeometryStreamer`).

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

Bit `0x10000` marks PS2-native data. Three things differ from generic textures:

1. **Pixels are swizzled** in the GS memory layout:
   - 8-bit indices use the standard PSMT8 unswizzle.
   - 4-bit indices: unpack the nibbles linearly (low nibble first), _then_ apply the PSMT8 unswizzle. The usual PSMT4 algorithm gives garbage here. This was verified visually on UI text.
2. **256-colour palettes use CSM1 ordering**: in each block of 32 entries, entries 8–15 and 16–23 are swapped.
3. **Alpha uses the PS2 range**: `0x80` = opaque, so it's rescaled ×2 and clamped.

Unflagged textures are linear, with 4-bit indices packed low nibble first and 16-entry palettes.

### Geometry (`NiPS2GeometryStreamer`) — not decoded yet

In track pieces and props, `NiTriStripsData` holds only the vertex and triangle **counts**: no vertices, strips, normals, UVs or colours. The real geometry is in a single `NiPS2GeometryStreamer` root block per file. Car models also have generic positions and normals, but their **UVs** exist only in the streamer.

First observations (`tracks/t01/models/t01gtunn.nif`: 142 vertices, 80 triangles, 4,242-byte streamer):

- It starts with a small header (`u32 1`, `u32 0x0f`, …).
- After that come 16-byte vectors of `float x, y, z` plus a fourth word that is either `0x80000000` or `0x3f800000`. This looks like the PS2 VU convention, where a high bit marks "don't draw" (ADC) at strip restarts.
- The data starts 2 bytes off 16-byte alignment, so the header is probably 18 bytes long.

Next step: map the full layout (header fields, attribute arrays for UVs, colours and normals, and how strips are split) against the counts in the matching `NiTriStripsData` blocks.

## Wii differences (not handled yet)

- `NiTriStripsData` and `NiPersistentSrcTextureRendererData` don't match the generic layout (3,742 and 718 blocks fail validation).
- Geometry is in the custom `SRWiiDisplayList` block (GX display lists).
- Many textures are external `.dds`/`.tga` files next to the models. These are the main value of the Wii upgrade layer and are simple to read.
