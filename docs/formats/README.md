# File formats

One document per format, covering what we know about it, how we found out, and what is still unknown. Real game data is never committed. Describe structures in prose, tables or ImHex patterns instead of pasting file contents.

| Format | Doc | Status |
|---|---|---|
| Disc layout (PS2 / Wii) | `disc-layout.md` | PS2 surveyed (see [PLAN.md §1](../PLAN.md#1-what-the-discs-contain-recon-2026-12-05)); Wii pending |
| NIF (Gamebryo 20.3.0.9) | `nif.md` | Documented upstream by niftools; game-specific blocks TBD |
| XDS (`XDS!` / `MabStream`) | `xds.md` | Unknown |
| TRK (`SRTrackPieceSaveData`) | `trk.md` | Unknown |
| FSB / FEV (FMOD Ex) | `fsb.md` | Documented upstream (vgmstream) |
| Bink (`.bik`) | — | Decodable with FFmpeg |
