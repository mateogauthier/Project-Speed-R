# Project Speed-R

An open-source, browser-based engine for *Speed Racer: The Videogame* (2008, PS2/Wii), with online multiplayer, modern graphics, and button prompts that match your controller.

> **Status: planning / pre-alpha.** Nothing is playable yet. See the [roadmap](docs/PLAN.md).

## No game files included

This repository contains **no game assets** and never will. Whoever runs a server provides their own legally obtained copy of the game. The server extracts the assets from it and serves them only to players the operator has invited. Friends just open the link; they don't need to upload anything.

The project is meant for **private use among friends**. Don't expose a server with extracted assets on a public, unauthenticated URL.

## How it works

This is not an emulator. Project Speed-R is a new engine, written in TypeScript, that loads the original game's data:

- **From your disc:** car and track models, textures, music, sound, video, menus, and the car and AI tuning values.
- **From this project:** the renderer, physics, input, game rules, AI behaviour and multiplayer networking.

The approach is the same as projects like OpenMW: the original content, running on a new engine.

## Repository layout

```
packages/
  formats/     parsers for the game's file formats (ISO, zip, NIF, XDS, TRK, FSB)
  extractor/   disc image → normalized assets (runs on the server)
  engine/      renderer, physics, input & controller glyphs, audio
  game/        Speed Racer rules: racing, boost, car-fu, AI, HUD, menus
  server/      serves the app + extracted assets to invited players; multiplayer
apps/
  web/         the playable site
  viewer/      dev tool for browsing extracted assets
docs/
  PLAN.md      feasibility, architecture and roadmap
  formats/     reverse-engineering notes for each file format
dumps/         your disc images (gitignored)
extracted/     local extraction output (gitignored)
```

## For developers

The build tooling isn't set up yet. For now:

1. Put your own disc image(s) in [`dumps/`](dumps/warning.md). The PS2 version (`SLUS_218.12`) is the primary target.
2. Read [docs/PLAN.md](docs/PLAN.md) for the roadmap and the list of tools (PCSX2, Dolphin, Ghidra, NifSkope, ImHex).

**Never commit game data:** no disc images, extracted assets, or files copied from the disc. The [.gitignore](.gitignore) blocks the common formats, but check what you stage.

## License

[GPL-3.0](LICENSE).

*Speed Racer* and all related names and assets are the property of their respective owners. This project is not affiliated with or endorsed by them.
