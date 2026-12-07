# Decisions

The project's main decisions: what was decided, why, and what follows from it. Newest first. Don't reopen a decision without a new reason; when one changes, add a new entry that supersedes the old one.

## Open

### ODE or Rapier for the car physics

The original runs its cars on ODE's QuickStep solver (see [executable/README.md](executable/README.md)). Our engine uses Rapier. Part of how the cars feel comes from the solver: how contacts, friction and constraints resolve. The options:

1. **Run ODE in the browser** for the cars (ODE is open source: BSD or LGPL, our choice; compiled to WebAssembly). This is the most faithful, if the game's settings (ERP, CFM, iterations) and contact parameters are reproduced.
2. **Keep Rapier** and match the game's force logic and ODE's relevant behaviour.

Decide once the vehicle code has been read (step 3 in [executable/README.md](executable/README.md#order-of-work)). It depends on how much the game relies on ODE contacts and joints, and how much on its own forces. With option 1, use ODE under its BSD licence so it fits the MIT project.

**What the handling review found (2026-12-06, [executable/vehicle-handling.md](executable/vehicle-handling.md)):** on the road, the cars depend little on the solver. The wheels are rays, not bodies. Suspension, grip, drift, slide, gravity and track following are forces that the game computes and adds to one rigid body, and the steering sets the yaw rate directly. No joints were seen in the functions read. ODE's contacts act only where the body's capsules touch the road, a wall or another car. So option 2 can follow the original closely in normal driving, given the same order of forces and the same tick; collisions are where the two would differ. The contact parameters (`0x0043ae70`) and the road edge aren't read yet, so this stays open until they are. Either way, the physics has to tick as the original does: once per frame, with that frame's `dt`.

**What the implementation found (2026-12-06):** the contact callback is now read in part ([Contacts](executable/vehicle-handling.md#contacts-0x0043ae70)). A contact starts with no friction, and nothing read adds any between a car and the road, so on the road the solver only keeps the car's capsules out of the surface. The handling was then implemented on Rapier with frictionless capsules (`packages/game/src/handling/`, `vehicle.ts`), and the car drives a lap. That supports option 2 for normal driving. Still open: contacts between cars (the original uses a second, heavy body and soft contacts), the scenery's contact categories, the road edge, and a comparison with the original in PCSX2. Decide after those.

## 2026-12-06: Rebuild the gameplay from the original executable

**Decision:** gameplay (driving, grinding, camera, race rules, AI, car-fu) is reproduced from the original's logic, read from the PS2 executable with Ghidra and checked against the game running in PCSX2. The aim is behaviour that matches the original. Approximations made from setting names are no longer the target.

**Why:** the prototype's handling, camera and grinding are built on guesses from the names of the game's settings, and they don't feel like the original. The executable keeps about 185 class names and every settings key as strings, and the large libraries in it (ODE, Lua, FMOD, Gamebryo, libpng) are known code, so the game's own logic is a tractable amount to read. It's mostly vector maths and calls into ODE, which ports cleanly.

**Consequences:**

- Answers PLAN open question 2: the target is the original's behaviour, not "inspired by".
- [executable/](executable/README.md) records the findings, one page per subsystem; the code is written from those pages.
- The current gameplay code (`vehicle.ts`, `edge-grind.ts` (replaced on 2026-12-07 by `handling/edge.ts`), `road-edges.ts` (removed on 2026-12-07: the edges come from the decoded profiles), `chase-camera.ts`, `race.ts` (rewritten on 2026-12-07 from the original's race rules)) is a placeholder. It's replaced one subsystem at a time, keeping its tests where they still apply.
- Order: tooling, then the camera as the pilot, vehicle handling, grinding, race rules, AI, then boost, health and car-fu.

## 2026-12-06: Decompiled code stays out of the repository

**Decision:** decompiler output, disassembly and Ghidra projects are never committed. They live in the gitignored `re-workspace/` or outside the repository. What we commit is a description of the behaviour in our own words, and our own implementation of it.

**Why:** decompiled code is the original's copyrighted code. Writing our own description, then our own code from it, keeps the project's code its own. This is the same principle as never committing game data.

## 2026-12-06: MIT License

**Decision:** the project is licensed under MIT, no longer GPL-3.0-or-later. New files carry `SPDX-License-Identifier: MIT`. Third-party code must have a permissive licence (MIT, BSD, Apache-2.0, ISC, zlib, CC0); no copyleft code is added.

**Why:** the owner's choice; a permissive licence makes the code easy to reuse. Mateo Gauthier is the only human contributor, and every dependency is permissive, so the change needed no one else's consent.

**Consequences:** the licence covers this project's code and documentation only, never the game or its assets.

## 2026-12-05: Stack

**Decision:** TypeScript in a pnpm workspace, no build step for the packages (Vite for the apps), Vitest, Prettier; three.js for rendering, Rapier for physics.

**Why:** one language for the extractor, the client and the server; the parsers run in Node and in the browser.

## 2026-12-05: PS2 base, Wii upgrade layer

**Decision:** the PS2 dump is required and supplies the whole game. The Wii data is optional; when present, its larger textures and its player car models replace the PS2 ones.

**Why:** only the PS2 has baked road geometry and the sixth track (Skorost). The Wii has better textures and denser car models. See [formats/disc-layout.md](formats/disc-layout.md).

## 2026-12-05: Private, operator-hosted distribution

**Decision:** the person running the server supplies their own disc. The server extracts the assets and serves them only to the friends they invite. The repository never contains game data or console keys. If the project ever goes public, extraction moves into each player's browser; `formats` and `extractor` stay browser-compatible, and assets load only through `AssetSource`, so that stays possible.

**Why:** the game and the Speed Racer IP are still copyrighted. See [PLAN.md §3](PLAN.md#3-legal-and-distribution-model).

## 2026-12-05: Reimplement the engine, reuse the original data

**Decision:** write a new engine in TypeScript that loads the original game's data, rather than emulating the console or decompiling the whole game.

**Why:** emulation in the browser is too slow for a 3D racer and rules out better graphics and online play. A full matching decompilation of 5.3 MB of stripped C++ is years of work. See [PLAN.md §2](PLAN.md#2-feasibility). The 2026-12-06 decision refines this one: the engine stays ours, but the gameplay logic is now read from the executable.
