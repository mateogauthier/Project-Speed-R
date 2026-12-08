# File formats

One document per format, covering what we know about it, how we found out, and what is still unknown. Real game data is never committed. Describe structures in prose, tables or ImHex patterns instead of pasting file contents.

| Format                                | Doc                                    | Status                                                                |
| ------------------------------------- | -------------------------------------- | --------------------------------------------------------------------- |
| Disc layout (PS2 / Wii)               | [disc-layout.md](disc-layout.md)       | Both surveyed and compared                                            |
| NIF (Gamebryo 20.3.0.9)               | [nif.md](nif.md)                       | PS2 parsed: textures and geometry streamer decoded                    |
| Wii textures (GX, TGA/DDS/BMP)        | [wii-textures.md](wii-textures.md)     | Decoded; upgrade layer replaces matching PS2 textures                 |
| XDS (`XDS!` / `MabStream`)            | [xds.md](xds.md)                       | Structure decoded for all files; track and vehicle registries typed   |
| TRK (`SRTrackPieceSaveData`)          | [trk.md](trk.md)                       | Segment records decoded; road textures bound                          |
| Track layouts (`tNN.xds`)             | [track-layout.md](track-layout.md)     | Decoded (PS2): splines, joins, layouts, scenery, profile keys         |
| Road profiles (`game/profile_*.xds`)  | [track-profiles.md](track-profiles.md) | Decoded (PS2): outlines, hand-made LODs; runtime profile built        |
| Environment physics (`physics/*.xds`) | [physics.md](physics.md)               | Decoded (PS2): all shape types incl. heightfields                     |
| Settings XML (`game/*.xml`)           | [settings-xml.md](settings-xml.md)     | Vehicle settings and cameras parsed; formulas unknown                 |
| Menu screens (`ui/menudefs/*.xds`)    | [menudefs.md](menudefs.md)             | Decoded (PS2): window tree, properties, widgets; Lua handlers as text |
| FSB / FEV (FMOD Ex)                   | `fsb.md`                               | Documented upstream (vgmstream)                                       |
| Bink (`.bik`)                         | —                                      | Decodable with FFmpeg                                                 |
