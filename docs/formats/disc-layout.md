# Disc layout: PS2 vs Wii

Survey of both NTSC-U discs, done 2026-12-05. All numbers were measured from the dumps listed below. No game data is reproduced here.

|                          | PS2                                                          | Wii                                                                                  |
| ------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Disc ID                  | `SLUS_218.12`, v1.02                                         | `R3PEWR`, rev 0                                                                      |
| Dump                     | `Speed Racer (USA) (En,Fr,Es,Pt).iso` (ISO9660, unencrypted) | `Speed Racer - The Videogame (USA) (En,Fr,Es,Pt).rvz` (encrypted; Dolphin RVZ, zstd) |
| Build date of data files | 2008-08-24                                                   | 2008-03-14                                                                           |
| Executable               | `SLUS_218.12`: MIPS ELF, 5.3 MB, stripped                    | `sys/main.dol`: PowerPC DOL, 5.1 MB                                                  |

Checksums of these dumps are in [dumps/warning.md](../../dumps/warning.md#checking-your-dump) (`pnpm cli verify` checks the PS2 image).

The PS2 data is about five months newer. It looks like a later build of the same codebase, reworked for weaker hardware (see Tracks).

## How to extract

```sh
# PS2: plain ISO, then the data zip
7z x -oextracted/ps2-raw "dumps/Speed Racer (USA) (En,Fr,Es,Pt).iso"
7z x -oextracted/ps2-raw/zip extracted/ps2-raw/DATA/PS2.ZIP

# Wii: dolphin-tool (Flatpak: org.DolphinEmu.dolphin-emu) decrypts and extracts the game partition
flatpak run --filesystem="$PWD" --command=dolphin-tool org.DolphinEmu.dolphin-emu \
  extract -g -q -i "$PWD/dumps/Speed Racer - The Videogame (USA) (En,Fr,Es,Pt).rvz" -o "$PWD/extracted/wii-raw"
7z x -oextracted/wii-raw/zip extracted/wii-raw/DATA/files/wii_wiics.zip
```

## Disc structure

Both discs use the same scheme: one **uncompressed zip** with the game data, plus loose streamed media (audio and video) next to it.

|                        | PS2                                                                                | Wii                                                  |
| ---------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Data zip               | `DATA/PS2.ZIP` → `ps2_ps2/`                                                        | `files/wii_wiics.zip` → `wii_wiics/`                 |
| Zip size (unpacked)    | 153 MB, 1,319 files                                                                | 127 MB, 1,292 files                                  |
| Loose media            | `DATA/PS2_PS2/SOUNDS`, `DATA/PS2_PS2/UI/VIDEO`                                     | `files/wii_wiics/sounds`, `files/wii_wiics/ui/video` |
| Folders inside the zip | `game`, `homebutton`, `replays`, `resourcesets`, `save`, `scripts`, `tracks`, `ui` | same, minus `save` and `scripts`                     |

The two zips share 470 file paths. Most of the rest are the same assets in a different format (e.g. PS2 `*.nif` texture containers vs Wii `*.tga`/`*.dds`).

### File types inside the zip

| Type                     | PS2   | Wii            |
| ------------------------ | ----- | -------------- |
| `.nif`                   | 856   | 115            |
| `.trk` (NIF container)   | 36    | 0              |
| `.tga` / `.dds` / `.bmp` | 0     | 594 / 134 / 41 |
| `.xds`                   | 276   | 242            |
| `.xml`                   | 142   | 146            |
| `.lua` + `.luc`          | 1 + 1 | 0              |
| `.rpl`                   | 5     | 5              |

## Engine formats

|                   | PS2                                                                        | Wii                                                                                                     |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| NIF version       | Gamebryo 20.3.0.9                                                          | Gamebryo 20.3.0.9                                                                                       |
| NIF endianness    | little (header byte `0x01`)                                                | big (`0x00`)                                                                                            |
| XDS magic         | `XDS!0303l` (little)                                                       | `XDS!0303b` (big)                                                                                       |
| Geometry          | standard `NiTriStrips`/`NiTriStripsData` (+140 `NiPS2GeometryStreamer`)    | `NiTriStripsData` + custom **`SRWiiDisplayList`** (3,790 blocks, presumably pre-built GX display lists) |
| Embedded textures | `NiPixelData` + `NiPalette` (1,202 textures, 8 bpp paletted)               | `NiPersistentSrcTextureRendererData` (720 textures)                                                     |
| External textures | none                                                                       | TGA (mostly 8-bit paletted), DXT1 DDS, BMP                                                              |
| Custom blocks     | `SRTrackGeometrySaveExtraData`, `SRGbRangeLODData`, `SRTrackPieceSaveData` | `SRWiiDisplayList`, `SRGbGeometryGroup`                                                                 |

NIF header note: version, endianness byte, user version and block count are always little-endian. Every field after the block count follows the file's endianness. Both platforms' headers and block tables parse with that rule. Each file ends with a footer after the last block (not yet parsed).

## Quality comparison

### Textures (largest side, number of textures)

| Size | PS2 (embedded) | Wii (embedded) | Wii (external TGA/DDS)                                     |
| ---- | -------------- | -------------- | ---------------------------------------------------------- |
| ≤ 64 | 211            | 95             | many (UI)                                                  |
| 128  | 583            | 223            | 34                                                         |
| 256  | 347            | 311            | 104                                                        |
| 512  | 61             | 67             | 38 (plus about 100 more in the 480–640 range: UI/menu art) |
| 1024 | 0              | **24**         | **6** (e.g. track decals at 512×1024)                      |

The PS2's most common size is 128 px and its maximum is 512. The Wii's most common is 256 px, and it goes up to 1024 (the track backdrop/skybox models are 1024²).

### Car models (vertex count in strip geometry, first three cars)

Each car has two models, with suffixes `a` and `p` (exact meaning not yet known).

| Car         | PS2 `a` / `p` | Wii `a` / `p` |
| ----------- | ------------- | ------------- |
| Mach 6      | 1,914 / 2,991 | 3,977 / 3,242 |
| Racer X     | 1,996 / 3,222 | 4,138 / 3,365 |
| Snake Oiler | 2,416 / 3,537 | 4,793 / 3,687 |

The Wii `a` models have about twice the vertices of the PS2's. The `p` models are about 10% denser. Wii counts may undercount, since some geometry may live only in `SRWiiDisplayList` (on the `p` models that's only the hidden wreck debris).

### Tracks — the big structural difference

|                    | PS2                                                                                                       | Wii                                                                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tracks in registry | 6: Thunderhead, Onuris, Fuji, Aurora, Grand Prix, **Skorost**                                             | 5: no Skorost                                                                                                                                                                                    |
| Road geometry      | **pre-baked**: `tracks/tNN/geo/{fwd,rev}_{short,medium,long}.{nif,trk}`, about 3.4 M strip vertices total | **none on disc.** The executable references `roadbuilder_settings.xml` but no `geo/` path, so roads are presumably generated at runtime from track splines (`tNN.xds`, `handmade_profile_*.xds`) |

The PS2 executable also contains a leftover dev path (`fs:data/raw_data/cmn_content/tracks/%s/geo/...`). That supports the theory that the PS2 build bakes the road meshes offline from the same road builder.

Consequence: using the Wii as the track source would mean **reimplementing the procedural road builder**. The PS2 gives us finished road meshes directly. The track texture names match across platforms (e.g. `t01ttrk1_colr`), so PS2 road meshes can be paired with Wii textures.

(`track-list.xml` names track t02 "Occasus"; the registry `.xds` calls it "Onuris".)

### Audio (FMOD Ex)

|                | PS2      | Wii                            |
| -------------- | -------- | ------------------------------ |
| FSB version    | FSB4     | FSB4                           |
| Music          | 243 MB   | 247 MB                         |
| Speech         | 45 MB    | 34 MB + 45 MB `standalone.fsb` |
| Effects / menu | ≈ 2.3 MB | ≈ 2.6 MB                       |

The sizes are similar. The codecs differ (to check: PS2 probably PS-ADPCM, Wii probably GC-ADPCM). vgmstream handles both.

### Video (Bink 1, `BIKi`)

Both platforms use 640×480 at 29.97 fps with the same frame counts. The Wii encodes at a higher bitrate (e.g. attract video 119 MB vs 74 MB). The PS2 ships separate 4:3 and 16:9 versions.

## Conclusion

| Asset class                 | Best source                                       | Why                                                                                    |
| --------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Track road geometry         | **PS2**                                           | Baked meshes. Wii would need the road builder reimplemented. Only the PS2 has Skorost. |
| Track textures              | **Wii**                                           | Higher resolution, standard DDS/TGA files. Names match the PS2's.                      |
| Track props / skybox models | **Wii** (if `SRWiiDisplayList` decodes), else PS2 | Up to 1024² textures                                                                   |
| Car models                  | **Wii** (`p` models done), PS2 as fallback        | Denser meshes, 512² textures, gloss/glow maps                                          |
| UI images                   | **Wii**                                           | Plain TGA files, larger                                                                |
| Tuning XML, Lua, replays    | **PS2**                                           | Newer build (5 months later), includes Lua source                                      |
| Audio / video               | either; **Wii video** has a higher bitrate        |                                                                                        |

**Decision (2026-12-05):** use the **PS2 as the base** (complete game, all 6 tracks, baked roads, little-endian, standard geometry blocks) and add a **Wii upgrade layer** for textures and car models, matched by asset name. The pipeline must work with the PS2 alone, so a server without the Wii dump still runs, and use Wii assets where they're available.

## Open items

- Decode `SRWiiDisplayList` (GX display list format: vertex attributes, indices). The textures and the player car models are done: see [wii-textures.md](wii-textures.md).
- Confirm what `a` and `p` mean on car models (possibly LOD levels, or player vs AI).
- Check whether Wii tuning XML differs meaningfully from the PS2's (handling changes between builds).
- Parse the NIF footer (root block list).
- Identify FSB codecs per platform.
