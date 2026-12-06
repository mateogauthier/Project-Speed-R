# tools

Helpers for reverse-engineering and checking the game's formats. They read your local game data
(`extracted/ps2-raw/…`, see [docs/formats/disc-layout.md](../docs/formats/disc-layout.md)) and
print to the terminal or write to a folder you choose. **Never commit their output.**

| Command                                  | Purpose                                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `pnpm tool:nif survey <dir>`             | Parse every NIF below a folder; list size mismatches and unparsed block types. Run it after changing a block parser. |
| `pnpm tool:nif tree <file>`              | Scene graph of one model.                                                                                            |
| `pnpm tool:nif block <file> <index>`     | One block's decoded fields, or a hex dump if it has no parser yet.                                                   |
| `pnpm tool:nif textures <file> <outdir>` | Decode embedded textures to PNG.                                                                                     |
| `pnpm tool:xds survey <dir>`             | Parse every XDS below a folder; report failures and slow files.                                                      |
| `pnpm tool:xds tree <file> [max]`        | Object tree with guessed fields, the starting point for naming a struct's fields.                                    |
| `tools/screenshot.sh <out.png> '<hash>'` | Screenshot the running viewer (`pnpm viewer`) with headless Chromium.                                                |
| `pnpm guard [--staged]`                  | Reject game data and decompiler output in tracked (or staged) files. Runs in CI and in `.githooks/pre-commit`.       |
| `tools/ghidra/export.sh import\|export`  | Headless Ghidra: analyse `SLUS_218.12`, then export every function to `re-workspace/export/`.                        |
| `pnpm re survey\|annotate\|page\|status` | The local-model reverse-engineering loop; see [docs/executable/](../docs/executable/README.md#the-loop-pnpm-re).     |

For one-off investigations, a short script importing `packages/formats/src/index.ts` and run with
`pnpm tsx` works well. `ImHex` covers what these tools don't.

Scripts for Ghidra (headless analysis, exporting functions by string or class) belong here too; see
[docs/executable/](../docs/executable/README.md#tooling-to-set-up). They must write their output to
`re-workspace/` (gitignored), never into tracked folders.
