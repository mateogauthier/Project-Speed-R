# Project Speed-R

An open-source, browser-based engine for _Speed Racer: The Videogame_ (2008, PS2/Wii), with online multiplayer, modern graphics, and button prompts that match your controller.

> **Status: pre-alpha.** A drivable prototype runs in the browser (any car, any track, approximate handling); there are no races yet. See the [roadmap](docs/PLAN.md).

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
  engine/      asset loading (AssetSource), input and button prompts, chase camera
  game/        driving line, physics world, handling; later racing, boost, car-fu, AI
  server/      serves the app + extracted assets to invited players; multiplayer
apps/
  web/         the game (drivable prototype for now)
  viewer/      dev tool for browsing extracted models
tools/         inspection scripts for reverse-engineering
docs/
  PLAN.md      feasibility, architecture and roadmap
  ARCHITECTURE.md  how the current code fits together
  formats/     reverse-engineering notes for each file format
dumps/         your disc images (gitignored)
extracted/     local extraction output (gitignored)
```

## For developers

Requires Node.js 22+ and pnpm.

1. Put your own disc image(s) in [`dumps/`](dumps/warning.md). The PS2 version (`SLUS_218.12`) is the primary target; `pnpm cli verify` checks it.
2. `pnpm install`, then `pnpm extract` to convert the disc into `extracted/assets/`.
3. `pnpm viewer` to browse the extracted models at http://localhost:5173, or `pnpm web` to drive at http://localhost:5174.
4. `pnpm test` runs the test suite. Tests that need game data skip themselves if it's absent.

More reading:

- [CONTRIBUTING.md](CONTRIBUTING.md): rules, setup, checks and the reverse-engineering workflow.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the current code fits together.
- [docs/PLAN.md](docs/PLAN.md): the roadmap.
- [docs/formats/](docs/formats/): the reverse-engineered file formats.
- [tools/](tools/README.md): inspection tools for format work.

**Never commit game data:** no disc images, extracted assets, or files copied from the disc. The [.gitignore](.gitignore) blocks the common formats, but check what you stage.

## License

[MIT](LICENSE). The license covers this project's own code and documentation only, never the game or its assets.

_Speed Racer_ and all related names and assets are the property of their respective owners. This project is not affiliated with or endorsed by them.
