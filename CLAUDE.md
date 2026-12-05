# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A browser-based engine for *Speed Racer: The Videogame* (2008, PS2/Wii). It is **not an emulator**: it's a new TypeScript engine (renderer, physics, input, game rules, multiplayer) that loads the original game's data, which is extracted from the server operator's own disc. Roadmap, architecture and rationale are in [docs/PLAN.md](docs/PLAN.md).

**Distribution model (user's decision, for private use with friends):** the server runs the extractor on `dumps/` → `extracted/` and serves those assets to authenticated (invited) players. Friends never upload anything. Keep asset serving behind auth. The client loads assets only through an `AssetSource` abstraction, and `formats`/`extractor` stay browser-compatible, so the project can move to in-browser extraction if it ever goes public. Don't re-argue this model unless public release comes up.

**Status:** the folder structure and docs exist, but there is no code yet. The build tooling (pnpm workspaces, Vite, TypeScript) isn't set up, so there are no build, lint or test commands. Update this file when they're added.

## Layout

`packages/` holds the libraries: `formats` → `extractor` → `engine` → `game`, plus `server`. `apps/` holds `web` (the game) and `viewer` (the asset browser). Each folder's README states its purpose.

- `packages/formats` must stay free of DOM and Node APIs, so the parsers can run in Node (server-side extraction, now) and in the browser (if the project goes public).
- Reverse-engineering findings go in `docs/formats/<format>.md`, indexed in [docs/formats/README.md](docs/formats/README.md).

## Game data rules (critical)

- **Never commit, stage or paste game data:** disc images, extracted files, or verbatim XML/Lua copied from the disc. Describe structures instead. `.gitignore` blocks `dumps/*` (except `warning.md`), `extracted/`, disc images and raw asset extensions, but still check what you stage.
- `dumps/` holds the user's own copies: `Speed Racer PS2.zip` / `Speed Racer Wii.zip` (torrentzip backups), plus the unpacked `.iso` (PS2, `SLUS_218.12`) and `.rvz` (Wii) as working copies. Don't unpack the multi-GB images inside the repo without asking. Ad-hoc inspection goes in a scratch location, and pipeline output goes in `extracted/`.
- Never embed console encryption keys in the repo.

## PS2 disc facts (verified)

- Game data is in `DATA/PS2.ZIP` (uncompressed zip). Inside it, `ps2_ps2/` has these subfolders: `game/`, `tracks/t01`–`t06`, `ui/`, `scripts/`, `resourcesets/`, `replays/`.
- Models, textures and track pieces are Gamebryo NIF **20.3.0.9**. `.trk` files are NIF containers with custom `SR*` blocks.
- Tuning values (vehicle, AI, cameras) are plain XML. `.xds` is a custom binary format (`XDS!` magic, `MabStream`) that hasn't been decoded yet.
- Lua 5.0 scripts ship with their source code. Audio is FMOD Ex (`.fsb`/`.fev`), video is Bink 1.
- The executable is stripped MIPS C++ (no symbols). Use Ghidra with ghidra-emotionengine-reloaded.
- NIF header quirk: version, endianness byte, user version and block count are always little-endian. Every field after them follows the file's endianness.

## Asset sources (decided)

**PS2 is the base, Wii is an optional upgrade layer.** The PS2 dump is required and supplies everything: all 6 tracks, pre-baked road meshes in `tracks/tNN/geo/`, the newer tuning XML and the Lua source. When the Wii dump is present, its textures (higher resolution, plain DDS/TGA files) and denser car models replace the PS2 ones, matched by asset name. The pipeline must work with the PS2 dump alone. The Wii has no baked road geometry (it builds roads at runtime) and no Skorost track. Its NIFs are big-endian and use a custom `SRWiiDisplayList` geometry block. Details are in [docs/formats/disc-layout.md](docs/formats/disc-layout.md).

Extraction for development: PS2 with `7z`. For the Wii, use `dolphin-tool` via Flatpak (`flatpak run --filesystem="$PWD" --command=dolphin-tool org.DolphinEmu.dolphin-emu extract -g ...`). Output goes to `extracted/ps2-raw` and `extracted/wii-raw`.
