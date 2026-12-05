# Game dumps go here

This folder is for **your own legally obtained** copies of *Speed Racer: The Videogame*. Nothing in it except this file is tracked by git, and no game files are provided by this project.

Supported dumps (NTSC-U):

| Platform | File | Notes |
|---|---|---|
| PS2 | `Speed Racer (USA) (En,Fr,Es,Pt).iso` (`SLUS_218.12`) | Primary source |
| Wii | `Speed Racer - The Videogame (USA) (En,Fr,Es,Pt).rvz` | Optional; extract the disc's files with `dolphin-tool` |

Keep any `.zip` originals as backups, and put the unpacked `.iso` / `.rvz` next to them for the tools to use.

## Checking your dump

Run `pnpm cli verify` for the PS2 image. For the Wii image, run `dolphin-tool verify` (see [disc-layout.md](../docs/formats/disc-layout.md#how-to-extract)). The known good dumps are:

| Platform | Size (bytes) | CRC32 | SHA-1 |
|---|---|---|---|
| PS2 `.iso` | 2,877,095,936 | `738e48ca` | `67b79c35e7419dd028527b4e355139ee93958fa0` |
| Wii (uncompressed ISO, as reported by `dolphin-tool verify`) | — | `ef4fbaf0` | `21e8c30201c222636478b72842359e6097d00685` |

These hashes come from the maintainer's dumps; Dolphin reports no problems with the Wii image. They haven't been cross-checked against Redump yet.
