# XDS ("MabStream" data files)

XDS is the game's binary data format: registries, track layouts, physics props, menus, HUD splines, fonts, language tables and input maps. It's written by the developer's "Mab" framework. The files were compiled from XML; one even keeps its source name, `t01.xml`. Neither disc contains the XML sources.

Decoder: [`packages/formats/src/xds.ts`](../../packages/formats/src/xds.ts). Typed views: [`xds-registries.ts`](../../packages/formats/src/xds-registries.ts).

**Status:** the structure of **all 276 PS2 and 242 Wii files** parses completely. Field meanings are known only for the files listed under [Decoded files](#decoded-files).

## Header (36 bytes)

| Offset | Content                                                       |
| ------ | ------------------------------------------------------------- |
| 0      | `XDS!`                                                        |
| 4      | version, ASCII `0303`                                         |
| 8      | byte order of the **raw struct data**: `l` (PS2) or `b` (Wii) |
| 9      | 3 bytes, always `04 01 00`                                    |
| 12     | u32, differs per file (checksum or schema hash)               |
| 16     | `02 00 0a 00`                                                 |
| 20     | u8 length (9) + `MabStream`                                   |
| 30     | `00 01`                                                       |
| 32     | u32 payload size                                              |

The stream framing (header, section headers, tokens, counts, string lengths) is **always little-endian**. Only the contents of raw structs follow the byte-order letter. Pointers stored inside raw structs are little-endian on both platforms.

## Structure

A payload is one or more **sections**, until the end of the file (which is padded with zeros):

```
section:  u8 classId   u8 version (always 1)   u16 count
          count × raw struct (contiguous)
          count × marker/tail (one per object, in order)
```

`classId` groups related root types but isn't a strict type id: class 6 is used with 8- and 40-byte structs, for example.

Every **object** is its raw C++ struct, exactly as laid out in console memory with pointers left in, followed by a **marker**:

```
00 00                    no dynamic members
09 00 <members> 1c 00    a tail listing the object's dynamic members, in declaration order
```

Members:

```
1b 00 02 00 <u16 length> <chars>    string (Latin-1, no terminator)
1a 00 02 00 <u16 count>             array: then `count` elements, each = raw struct + marker/tail
```

Root objects store all raws first and then all tails. Array elements are **interleaved**: raw, tail, raw, tail…

### Inferring struct sizes

Struct sizes aren't stored. They are compiled into the game, and the decoder infers them with a memoized search over candidate sizes:

- Every element of one array has the same size.
- Every marker and tail must parse, and the file must be consumed exactly.
- Every non-empty array must appear in its owner's raw struct, in member order, as `{u32 count, ptr}` or, for growable vectors, `{u32 count, u32 capacity ≥ count, ptr}`. Counts follow the raw byte order; pointers are always little-endian and lie in the console heap range.

Sizes aren't always multiples of 4: structs made only of chars and bools aren't padded. Track layouts, for example, contain 33-byte `{char[32], bool}` elements. Primitive arrays exist too, such as the 4,096 × 2-byte samples in the ground heightfields.

Evidence that the inferred sizes are right:

- All 100 class-17 sections are 104 bytes.
- All 33 track physics sections are 52 bytes.
- The independent big-endian Wii set parses with the same rules.

Parsing all PS2 files takes about 11 s.

### Generic JSON view

The extractor writes `<file>.xds.json` next to every XDS file: the object tree, plus **guessed fields** for each raw struct (`guessFields`: text, pointer, float, int, zero runs). It's a heuristic exploration aid, not a schema.

## Decoded files

### `game/track_registry.xds` → `game/tracks.json`

One root section with one object per track. Each object's raw struct holds two string pointers, and its tail holds the two strings: display name and folder id (`T01`…). PS2: 6 tracks. Wii: 5 (no Skorost).

### `game/vehicle_registry.xds` → `game/vehicles.json`

Root object (40 bytes): `{u32 count, ptr, char[32] build date}`. Its tail holds one array of vehicle structs, 292 bytes each, with no tails:

| Offset | Type         | Field                                                                                            |
| ------ | ------------ | ------------------------------------------------------------------------------------------------ |
| 0      | char[32] × 8 | id, driver, second driver name (unclear), team, car name, UI model, vehicle model, settings file |
| 256    | char[4]      | driver code (`SP`, `RX`, …)                                                                      |
| 260    | f32 × 4      | ratings in steps of 0.2 (probably the menu stat bars)                                            |
| 276    | f32 × 4      | RGBA theme colour                                                                                |

The 32-byte text fields have no room for a terminator: longer values are **truncated in the data itself**, e.g. a settings file name ending in `.x`. PS2: 25 vehicles. Wii: 20.

## Observed, not yet decoded

| File(s)                                                                     | Contents                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tracks/tNN/tNN.xds`                                                        | Track layout. The root (104 bytes, source name `tNN.xml`) holds arrays of track pieces (name, spline points of 40 bytes: `t`, position, tangent, up), layouts (`short`/`medium`/`long` with lists of `{track_join_N, bool}`) and more. |
| `tracks/tNN/physics/*_props*.xds`                                           | Physics props: a 100-byte struct per prop with a shape string (`BOX`), apparently half-extents and a position.                                                                                                                         |
| `tracks/tNN/physics/*_ground_hf.xds`                                        | Ground heightfield: arrays of 16-bit samples (e.g. 4,096 = 64 × 64).                                                                                                                                                                   |
| `game/champ_struct.xds`, `profile_dictionary.xds`, `handmade_profile_*.xds` | Championship structure, road profiles and splines.                                                                                                                                                                                     |
| `ui/menudefs`, `ui/language`, `ui/font`, `ui/hud/splines`                   | Menu layouts, string tables, font metrics, HUD curves (NURBS control points and weights).                                                                                                                                              |
| `resourcesets/*_action_map_*.xds`                                           | Input action maps: action names with controller bindings (`MabPS2Controller`, `MAB_PS2_STICK_LX`, …).                                                                                                                                  |
