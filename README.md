# Project Speed-R

An open-source, browser-based engine for _Speed Racer: The Videogame_ (2008, PS2/Wii), with online multiplayer, modern graphics, and button prompts that match your controller.

> **Status: pre-alpha.** Single races against the AI are playable in the browser, on any of the six tracks with any of the 25 cars. Online multiplayer is playable: a race server hosts matches that friends join from the browser, with bots in the empty seats if the host wants them. **Current focus:** rebuilding the gameplay from the original's own logic, read from the executable with Ghidra. See the [roadmap](docs/PLAN.md), the [decisions](docs/decisions.md) and the [open work](docs/open-work.md).

## Status

**Working now:**

- **Assets:** the extractor turns the PS2 disc into models, textures, tracks, collision, tuning values, sound and music. With the Wii data as well, its sharper textures and car models are used.
- **Rebuilt from the executable:** the handling, the camera, road contact and road edges (grinding), jumps and respawns, the race rules (grid, laps, standings), the AI with its car-fu, boost and health bars, the controls, and the screen filter. Most of this has been read from the code but not yet compared against the game running in an emulator.
- **Online races:** a race server (`pnpm server`) hosts many matches at once. Players pick a name once, then browse a table of matches (with the server's ping and load), create one (route, laps, speed class, bots on or off, an optional password) or join one; a race in progress can be watched and the next one raced. In a match each player picks a car (no two alike) and votes for the track or for a random one; the host starts once everyone is ready. Other players' cars move smoothly between the server's updates, and your own car responds at once.
- **Sound:** the original's engine, car, impact and boost sounds, the race music, and the rivals' spoken lines.
- **The game in the browser:** menus, race setup (track, layout, laps, car; 20 cars a race), the race HUD, the pause menu and the results screens. Gamepads work, with button prompts to match, and the controls can be remapped. Graphics options include anisotropic filtering.

**Not yet:** the championship and player profiles, replays, the countdown and help texts, and the menus' background videos. Handling feel and some AI and road-edge problems still need work. [docs/open-work.md](docs/open-work.md) lists the known problems.

## No game files included

This repository contains **no game assets** and never will. Whoever runs a server provides their own legally obtained copy of the game. The server extracts the assets from it and serves them only to players the operator has invited. Friends just open the link; they don't need to upload anything.

The project is meant for **private use among friends**. Don't expose a server with extracted assets on a public, unauthenticated URL.

## How it works

This is not an emulator. Project Speed-R is a new engine, written in TypeScript, that loads the original game's data:

- **From your disc:** car and track models, textures, music, sound, video, menus, and the car and AI tuning values.
- **From this project:** the renderer, physics, input, game rules, AI behaviour and multiplayer networking.

The approach is the same as projects like OpenMW: the original content, running on a new engine. The gameplay logic is studied in the original executable and described in [docs/executable/](docs/executable/README.md), then written anew in TypeScript. No decompiled code is ever committed.

## Repository layout

```
packages/
  formats/       parsers for the game's file formats (ISO, zip, NIF, XDS, TRK, settings XML)
  extractor/     disc image → normalized assets (runs on the server)
  engine/        asset loading (AssetSource), input and button prompts, camera, materials,
                 screen filter, audio
  game/          driving line, physics world, handling, road edges, race rules, AI,
                 car-fu, sound rules
  server/        the race server: a lobby of matches, races of players and bots, browsers
                 follow; planned: serving the app and assets to invited players
apps/
  web/           the game: menus, races, HUD
  viewer/        dev tool for browsing extracted models
tools/           inspection scripts for format and executable work
docs/
  README.md      index of the documentation
  PLAN.md        goals, feasibility and roadmap
  decisions.md   the decision log
  ARCHITECTURE.md  how the current code fits together
  formats/       the game's file formats, one page each
  executable/    the original's gameplay logic, one page per subsystem
  gameplay/      how the prototype's gameplay works today
dumps/           your disc images (gitignored)
extracted/       local extraction output (gitignored)
re-workspace/    local Ghidra projects and decompiler output (gitignored, never committed)
```

## For developers

Requires Node.js 22+ and pnpm.

1. Put your own disc image(s) in [`dumps/`](dumps/warning.md). The PS2 version (`SLUS_218.12`) is the primary target; `pnpm cli verify` checks it.
2. `pnpm install`, then `pnpm extract` to convert the disc into `extracted/assets/`.
3. `pnpm viewer` to browse the extracted models at http://localhost:5173, or `pnpm web` to drive at https://localhost:5174 (the browser asks once to accept its development certificate, unless `certs/` holds one it trusts, e.g. from mkcert). For online races, also run `pnpm server` and choose Multiplayer (`#server=<host:port>` in the address for another server).
4. `pnpm test` runs the test suite. Tests that need game data skip themselves if it's absent.

More reading:

- [CONTRIBUTING.md](CONTRIBUTING.md): rules, setup, checks and the reverse-engineering workflow.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the current code fits together.
- [docs/PLAN.md](docs/PLAN.md): the roadmap, and [docs/decisions.md](docs/decisions.md): why things are the way they are.
- [docs/executable/](docs/executable/README.md): reverse engineering the gameplay (rules, tooling, order of work).
- [docs/formats/](docs/formats/): the reverse-engineered file formats.
- [tools/](tools/README.md): inspection tools for format work.

**Never commit game data:** no disc images, extracted assets, or files copied from the disc. The [.gitignore](.gitignore) blocks the common formats, but check what you stage.

## License

[MIT](LICENSE). The license covers this project's own code and documentation only, never the game or its assets.

_Speed Racer_ and all related names and assets are the property of their respective owners. This project is not affiliated with or endorsed by them.
