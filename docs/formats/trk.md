# TRK (track layout metadata)

Each track has six baked layouts in `tracks/tNN/geo/`: forward and reverse, each in short, medium and long. Every layout is a pair of files:

- `<layout>.nif`: the road mesh (geometry in `NiPS2GeometryStreamer`, see [nif.md](nif.md)). It carries **no materials**.
- `<layout>.trk`: a NIF container with the game's own blocks describing the same layout.

Parser: [`packages/formats/src/nif/track.ts`](../../packages/formats/src/nif/track.ts). Texture binding: [`packages/extractor/src/track-materials.ts`](../../packages/extractor/src/track-materials.ts).

## Geo `.nif` structure

```
NiNode track_piece_N            (one per track piece; one more root than .trk pieces)
  NiLODNode seg_lod_K           (one per road SEGMENT; despite the name, not a level of detail)
    NiTriStrips                 road / start-grid segments: one mesh
    NiNode                      tunnel segments:
      NiTriStrips                 road surface
      NiTriStrips                 tunnel ceiling (same profile, about 13 units higher)
```

## `.trk` blocks

All roots, in this order: one `SRTrackPieceSaveData` per piece, then per segment an `SRTrackGeometrySaveExtraData` and an `SRGbRangeLODData`. The segment records are in the **same order as the `NiLODNode`s** of the geo file. The counts match in all 36 layouts.

### `SRTrackGeometrySaveExtraData` (21 bytes)

| Field        | Type | Meaning                                                                                                          |
| ------------ | ---- | ---------------------------------------------------------------------------------------------------------------- |
| length       | f32  | segment length (world units)                                                                                     |
| vStart, vEnd | f32  | V range of the segment's mesh ×100. The stored V is distance along the track ÷ 100, and matches the mesh exactly |
| vScale       | f32  | **texture V repeat factor**: 1.667 for road, 13.333 for start grid and tunnel                                    |
| offset       | f32  | distance offset within the piece (not established)                                                               |
| surface      | u8   | **1 road, 2 start grid, 3 tunnel**                                                                               |

Counts over all layouts: 11,686 road, 246 start-grid and 540 tunnel segments. The start grid is a run of 4–12 segments on the start straight, depending on the track (Thunderhead 12, Onuris 5, Fuji 7, Aurora 6, Grand Prix 4, Skorost 7), so segments aren't grid slots. Its front edge is at distance 0 of the layout's driving line; the original's start/finish line is 0.1 of the start piece before it ([../executable/race-rules.md](../executable/race-rules.md)); see [../race-flow.md](../gameplay/race-flow.md).

### `SRTrackPieceSaveData` (8 bytes)

Two floats; the second equals the first segment's `vEnd`. Not otherwise established.

### `SRGbRangeLODData` (28 bytes)

Not decoded. Probably the LOD distance range of the segment (it ends in a large float, e.g. 5000, which matches `lod_distance_ws_lod0` in `roadbuilder_settings.xml`).

## Road textures

The track's `resources.xml` lists its road textures by role:

| Resource name         | Texture                   | Used for                                       |
| --------------------- | ------------------------- | ---------------------------------------------- |
| `track_colourmap`     | `TNNTTRK1_colr` (512×512) | road segments, and the road surface in tunnels |
| `startgrid_colourmap` | `TNNTTRK1_star` (512×64)  | start-grid segments                            |
| `tunnel_colourmap`    | `TNNTTRK1_tunn` (512×64)  | tunnel ceilings                                |

### UV mapping

The road cross-section is a closed profile. U runs from 0 to 2 around it:

| U          | Part of the profile                   |
| ---------- | ------------------------------------- |
| 0          | underside, at the centerline          |
| 0.125–0.25 | one side, up to the kerb              |
| 0.25–1.75  | the driving surface                   |
| 1.75–2     | the other side, back to the underside |

The texture coordinates the game samples are:

- **U × 0.5**: puts the texture's center on the centerline and its edge stripes on the kerbs.
- **V × vScale**: the 512×64 textures need 8× the repeats of the 512×512 road texture, which is exactly the vScale ratio.

These scales are derived from visual checks: checker squares come out roughly square, and kerb stripes sit on the kerbs. They haven't been confirmed against the running game yet; compare with PCSX2 when the viewer exists.

Unused here: `TNNTSTR1_dec1`/`_glow` (start-line decal and glow) are commented out in every `resources.xml`. `TNNTSPD1_colr` is the speed-up pad texture (`level_speedup`), used by trackside objects, not the road mesh.
