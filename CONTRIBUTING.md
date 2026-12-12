# Contributing

Thanks for helping! This guide covers setup, the project's rules, and how the
reverse-engineering work is done. For _what_ we're building and why, read
[docs/PLAN.md](docs/PLAN.md). For how the code fits together, read
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Ground rules

1. **Never commit game data.** That means no disc images, extracted or converted files (models, textures, audio, video), and no text, XML or Lua copied from the disc. Format docs describe structures in tables and prose; they don't paste data. [.gitignore](.gitignore) and CI block the common formats, but check `git status` before every commit.
2. **No console keys, no copyrighted branding** in the repository or the project's own presentation.
3. **License:** the project is MIT-licensed. Every source file starts with:
   ```ts
   // SPDX-License-Identifier: MIT
   // Copyright (c) 2026 Project Speed-R contributors
   ```
   Third-party code or assets must have an MIT-compatible permissive licence (MIT, BSD, Apache-2.0, ISC, zlib, CC0 and similar) and keep their notices. Don't add copyleft (GPL, LGPL) code to the repository.
4. **Decompiled code stays out.** Decompiler output, disassembly and Ghidra projects belong in the gitignored `re-workspace/`, never in a commit. Commit a description of the behaviour in your own words ([docs/executable/](docs/executable/README.md#rules)), then an implementation written from it.
5. **Distribution model:** the project is for private use among friends. A server operator supplies their own disc and serves the extracted assets to invited players only (see [docs/PLAN.md §3](docs/PLAN.md#3-legal-and-distribution-model)).

## Setup

You need Node.js 22+, pnpm, and your own copy of the game.

```sh
pnpm install
git config core.hooksPath .githooks   # once per clone: the pre-commit guard (pnpm guard --staged)
# put your PS2 image in dumps/ (see dumps/warning.md for the expected file)
pnpm cli verify        # checks the image against the known good dump (~10 s)
pnpm extract           # dumps/*.iso -> extracted/assets (~20 s)
pnpm viewer            # browse the models at http://localhost:5173
pnpm web               # drive (prototype) at http://localhost:5174
pnpm server            # race server on ws://localhost:5180; race at http://localhost:5174/#play=localhost:5180&car=mach_6
```

For format work you also want the raw files unpacked. The steps are in [docs/formats/disc-layout.md](docs/formats/disc-layout.md#how-to-extract): the PS2 data goes to `extracted/ps2-raw/` and the Wii data to `extracted/wii-raw/`. Tests that need game data look there and skip themselves if it's absent.

## Checks

```sh
pnpm typecheck
pnpm test                                        # all tests
pnpm vitest run packages/formats/test/xds.test.ts  # one file
pnpm format          # or format:check
```

CI runs the same checks on every pull request, without game data. **Run `pnpm test` locally with the data extracted** before opening a PR, because the data tests are the ones that catch format mistakes.

## Reverse-engineering workflow

What has worked so far:

1. **Survey first.** Count block types, sizes and values across _all_ files before guessing. The [tools](tools/README.md) help: `pnpm tool:nif survey`, `pnpm tool:xds tree`, and so on.
2. **Make the format check itself.** Prefer parsers that fail loudly. NIF block parsers must consume exactly the recorded block size. The XDS decoder must consume the whole file and match counts against raw structs. A size mismatch means a wrong field layout: fix it, don't loosen the check.
3. **Cross-check with independent data.** The Wii files (big-endian, different contents) have confirmed several PS2 findings. Generic data stored next to platform data (e.g. car positions next to the PS2 streamer) is a free answer key.
4. **Look at the result.** Decode textures to PNG and render models in the viewer. `tools/screenshot.sh` captures the viewer headlessly. Several bugs were only visible in pictures (swizzled textures, wrong axes, black materials).
5. **Write it down.** Each format has a page in [docs/formats/](docs/formats/README.md) covering layout, evidence, and what's still unknown or only derived visually. Update it in the same PR as the code.

Useful external tools are listed in [docs/PLAN.md §6](docs/PLAN.md#6-what-we-need-tools): PCSX2, Dolphin, Ghidra, ImHex and NifSkope.

### The executable

Gameplay logic (handling, camera, grinding, race rules, AI) is read from the PS2 executable with Ghidra. The rules, tooling, what's known and the order of work are in [docs/executable/](docs/executable/README.md). In short:

1. **Find the way in through strings.** Every settings key and about 185 class names are strings in the executable, so they lead to the code that uses them. Label library code (ODE, Lua, FMOD, Gamebryo, libpng) and skip it.
2. **Describe, don't copy.** Write the subsystem page in prose, formulas and tables, citing function addresses. Keep the decompiler output in `re-workspace/`.
3. **Check it in the emulator.** Confirm values and behaviour in PCSX2 before relying on them, and compare our engine with the original frame by frame where possible.
4. **Replace, with tests.** Implement from the page, replacing the prototype's approximation, and keep or adapt its tests.

## Code conventions

- TypeScript, strict mode, formatted by Prettier (100 columns).
- `packages/formats` must stay free of DOM and Node APIs, so the parsers can also run in a browser.
- Assets are loaded only through `AssetSource` (`packages/engine`), never through hard-coded URLs.
- Tests live in `packages/*/test/`. Use synthetic data (see `Bytes` in `packages/formats/test/helpers.ts`) for unit tests, and `describe.skipIf(!hasPs2Data)` for tests on real data. Read game files inside `it`/`beforeAll`, never directly in a `describe` body: the body runs during collection even when the block is skipped, which breaks CI (no game data there).

## Commits and pull requests

- One logical change per commit. The subject is imperative, 72 characters or fewer ("Decode the XDS data format"); the body explains _why_.
- Branch from `main` (`re/camera`, `handling/…`, `docs/…`, `fix/…`), and open a PR with a summary, what's not included, and how it was tested.
- Before pushing, confirm the diff contains no game data:
  `git diff --name-only main | grep -iE '\.(iso|rvz|nif|glb|xds|trk|fsb|bik|png|dds|tga|gpr|gzf)$|re-workspace/'` should print nothing.
